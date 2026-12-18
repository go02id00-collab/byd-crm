package kr.byd.crmlink

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.provider.CallLog
import android.provider.Telephony
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.time.Duration
import java.util.concurrent.TimeUnit

object Sync {
    const val CH_CALLER = "caller"
    const val CH_MEMO = "memo"
    const val CH_STATUS = "status"
    const val KEY_NOTE = "note"
    private val mutex = Mutex()

    fun channels(ctx: Context) {
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CH_CALLER, "고객 전화 표시", NotificationManager.IMPORTANCE_HIGH))
        nm.createNotificationChannel(NotificationChannel(CH_MEMO, "통화 후 메모", NotificationManager.IMPORTANCE_DEFAULT))
        nm.createNotificationChannel(NotificationChannel(CH_STATUS, "연결 상태", NotificationManager.IMPORTANCE_LOW))
    }

    fun schedule(ctx: Context) {
        val wm = WorkManager.getInstance(ctx)
        wm.enqueueUniquePeriodicWork(
            "periodic", ExistingPeriodicWorkPolicy.KEEP,
            PeriodicWorkRequestBuilder<SyncWorker>(15, TimeUnit.MINUTES).build(),
        )
        watchChanges(ctx)
    }

    /** Re-armed after every change: fires shortly after a call ends or a text arrives. */
    fun watchChanges(ctx: Context) {
        val c = Constraints.Builder()
            .addContentUriTrigger(CallLog.Calls.CONTENT_URI, true)
            .addContentUriTrigger(Telephony.Sms.CONTENT_URI, true)
            .setTriggerContentUpdateDelay(Duration.ofSeconds(3))
            .setTriggerContentMaxDelay(Duration.ofSeconds(20))
            .build()
        WorkManager.getInstance(ctx).enqueueUniqueWork(
            "changes", ExistingWorkPolicy.REPLACE,
            OneTimeWorkRequestBuilder<ChangeWorker>().setConstraints(c).build(),
        )
    }

    fun now(ctx: Context) {
        WorkManager.getInstance(ctx).enqueueUniqueWork(
            "now", ExistingWorkPolicy.KEEP, OneTimeWorkRequestBuilder<SyncWorker>().build(),
        )
    }

    /** One pass: memo prompts, then upload and refresh when the Mac is reachable. */
    suspend fun run(ctx: Context): String = mutex.withLock {
        withContext(Dispatchers.IO) {
            val prefs = Prefs(ctx)
            if (!prefs.paired) return@withContext "연결 안 됨"
            promptMemos(ctx, prefs)
            if (!Api.onWifi(ctx)) return@withContext "와이파이 아님"
            try {
                val api = reach(ctx, prefs) ?: run {
                    prefs.lastError = "맥을 찾지 못했습니다. 맥과 같은 와이파이인지, CRM이 켜져 있는지 확인하세요."
                    return@withContext "맥 없음"
                }
                // Refresh the customer copy first so matching uses the newest list.
                Customers.save(ctx, api.get("/m/contacts", 8000))
                Phonebook.clearCache()
                if (prefs.metaVersion < 1) {
                    // 0.1.6: resend history once so the Mac learns call length and saved-contact flags.
                    prefs.callCursor = 0; prefs.smsCursor = 0; prefs.metaVersion = 1
                }
                try {
                    val hints = Phonebook.hints(ctx)
                    val hash = hints.toString().hashCode()
                    if (hash != prefs.hintsHash) {
                        api.post("/m/contact-hints", JSONObject().put("items", hints), 15000)
                        prefs.hintsHash = hash
                    }
                    val day = System.currentTimeMillis() / 86_400_000L
                    if (day != prefs.scanDay) {
                        api.post("/m/diagnostics", JSONObject().put("recording_folders", Phonebook.recordingFolders(ctx)))
                        prefs.scanDay = day
                    }
                } catch (e: ApiException) { if (e.code == 401) throw e }
                val notes = prefs.pendingNotes()
                val left = ArrayList<JSONObject>()
                for (n in notes) {
                    try { api.post("/m/notes", n) } catch (e: ApiException) { if (e.code >= 500) left.add(n) }
                }
                prefs.savePendingNotes(left)
                var rounds = 0
                while (rounds++ < 20) {
                    val batch = Collector(ctx, prefs).collect()
                    if (batch.items.isNotEmpty()) {
                        api.post("/m/communications", JSONObject().put("items", JSONArray(batch.items)), 15000)
                    }
                    val moved = batch.callCursor != prefs.callCursor || batch.smsCursor != prefs.smsCursor
                    prefs.callCursor = batch.callCursor
                    prefs.smsCursor = batch.smsCursor
                    if (!moved) break
                }
                try { Outbox.sync(ctx, api) } catch (e: ApiException) { if (e.code == 401) throw e } catch (e: java.io.IOException) { }
                try { Recordings.run(ctx, api) } catch (e: ApiException) { if (e.code == 401) throw e } catch (e: java.io.IOException) { }
                prefs.lastSync = System.currentTimeMillis()
                prefs.lastError = null
                "완료"
            } catch (e: ApiException) {
                if (e.code == 401) {
                    prefs.clearConnection(); Customers.wipe(ctx)
                    prefs.lastError = "CRM에서 이 폰의 연결이 해제되었습니다. 다시 연결하세요."
                } else prefs.lastError = e.message
                "오류"
            } catch (e: Exception) {
                prefs.lastError = if (e is java.security.cert.CertificateException || e.cause is java.security.cert.CertificateException)
                    "맥의 보안 인증서가 달라졌습니다. 연결을 해제하고 다시 연결하세요." else "동기화 실패: ${e.javaClass.simpleName}"
                "오류"
            }
        }
    }

    private suspend fun reach(ctx: Context, prefs: Prefs): Api? {
        val host = prefs.host ?: return null
        val api = Api(host, prefs.port, prefs.fingerprint, prefs.token)
        try {
            if (api.get("/m/hello", 1500).optString("server_id") == prefs.serverId) return api
        } catch (e: Exception) {
            if (e is java.security.cert.CertificateException || e.cause is java.security.cert.CertificateException) throw e
        }
        val found = Api.discover(ctx, prefs) ?: return null
        prefs.host = found
        return Api(found, prefs.port, prefs.fingerprint, prefs.token)
    }

    private fun promptMemos(ctx: Context, prefs: Prefs) {
        val calls = Collector(ctx, prefs).recentCustomerCalls()
        if (calls.isEmpty()) return
        val nm = NotificationManagerCompat.from(ctx)
        for (call in calls) {
            prefs.notifiedCall = maxOf(prefs.notifiedCall, call.id)
            if (!nm.areNotificationsEnabled()) continue
            val id = (call.id % Int.MAX_VALUE).toInt()
            val reply = Intent(ctx, NoteReceiver::class.java)
                .putExtra("customer_id", call.customer.id).putExtra("notification_id", id)
            val pi = PendingIntent.getBroadcast(ctx, id, reply, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
            val action = NotificationCompat.Action.Builder(R.drawable.ic_stat, "메모 남기기", pi)
                .addRemoteInput(RemoteInput.Builder(KEY_NOTE).setLabel("통화 내용 한 줄").build())
                .build()
            val n = NotificationCompat.Builder(ctx, CH_MEMO)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle("${call.customer.name}님과 통화했어요")
                .setContentText("메모를 남기면 CRM 타임라인에 저장돼요")
                .addAction(action)
                .setAutoCancel(true)
                .build()
            try { nm.notify(id, n) } catch (e: SecurityException) { }
        }
    }
}

class SyncWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        Sync.run(applicationContext)
        return Result.success()
    }
}

class ChangeWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {
    override suspend fun doWork(): Result {
        try { Sync.run(applicationContext) } finally { Sync.watchChanges(applicationContext) }
        return Result.success()
    }
}
