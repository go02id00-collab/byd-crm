package kr.byd.crmlink

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.telephony.SmsManager
import androidx.core.content.ContextCompat
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import java.util.concurrent.atomic.AtomicInteger
import kotlin.coroutines.resume

/**
 * Sends a text from this phone's own number. Android records it in the sent box,
 * so the next sync puts it in the CRM like any other text to a customer.
 */
object TextSender {
    private const val ACTION = "kr.byd.crmlink.SMS_SENT"
    private val seq = AtomicInteger(1)

    /** Bytes as Korean carriers count them: 90 bytes per SMS, longer becomes LMS. */
    fun bytes(text: String): Int { var n = 0; for (c in text) n += if (c.code < 128) 1 else 2; return n }

    /** Korean carriers deliver long texts as LMS only through the messaging app; the API would split them into pieces. */
    fun needsMessagesApp(text: String) = bytes(text) > 90

    fun openInMessages(ctx: Context, number: String, text: String) {
        val i = Intent(Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:$number"))
            .putExtra("sms_body", text).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(i)
    }

    /** Long text as one LMS (MMS with a single text part) through the system MMS service. */
    suspend fun sendLms(ctx: Context, number: String, text: String): String? {
        val sms = ctx.getSystemService(SmsManager::class.java) ?: return "이 폰에서 문자를 보낼 수 없습니다."
        val token = seq.getAndIncrement()
        val dir = java.io.File(ctx.cacheDir, "mms").apply { mkdirs() }
        val file = java.io.File(dir, "send-$token.pdu")
        file.writeBytes(Lms.sendReq(number, text))
        val uri = androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".mms", file)
        ctx.grantUriPermission("com.android.phone", uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        val result = withTimeoutOrNull(120_000) {
            suspendCancellableCoroutine<String> { cont ->
                val receiver = object : BroadcastReceiver() {
                    override fun onReceive(c: Context, i: Intent) {
                        if (i.getIntExtra("token", -1) != token) return
                        try { ctx.unregisterReceiver(this) } catch (e: Exception) { }
                        val err = if (resultCode == Activity.RESULT_OK) "" else "장문을 보내지 못했습니다 (오류 $resultCode)."
                        if (cont.isActive) cont.resume(err)
                    }
                }
                ContextCompat.registerReceiver(ctx, receiver, IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
                cont.invokeOnCancellation { try { ctx.unregisterReceiver(receiver) } catch (e: Exception) { } }
                val intent = Intent(ACTION).setPackage(ctx.packageName).putExtra("token", token)
                val pi = PendingIntent.getBroadcast(ctx, token * 100, intent, PendingIntent.FLAG_MUTABLE or PendingIntent.FLAG_ONE_SHOT)
                try {
                    sms.sendMultimediaMessage(ctx, uri, null, null, pi)
                } catch (e: Exception) {
                    try { ctx.unregisterReceiver(receiver) } catch (x: Exception) { }
                    if (cont.isActive) cont.resume("장문을 보내지 못했습니다: ${e.javaClass.simpleName}")
                }
            }
        }
        file.delete()
        return when (result) {
            null -> "보낸 결과를 확인하지 못했습니다. 폰의 메시지 앱에서 확인하세요."
            "" -> null
            else -> result
        }
    }

    /** Short text as SMS, long text as one LMS. */
    suspend fun sendAny(ctx: Context, number: String, text: String): String? =
        if (needsMessagesApp(text)) sendLms(ctx, number, text) else send(ctx, number, text)

    suspend fun send(ctx: Context, number: String, text: String): String? {
        val sms = ctx.getSystemService(SmsManager::class.java) ?: return "이 폰에서 문자를 보낼 수 없습니다."
        val parts = sms.divideMessage(text)
        val token = seq.getAndIncrement()
        val result = withTimeoutOrNull(60_000) {
            suspendCancellableCoroutine<String> { cont ->
                var left = parts.size
                var error: String? = null
                val receiver = object : BroadcastReceiver() {
                    override fun onReceive(c: Context, i: Intent) {
                        if (i.getIntExtra("token", -1) != token) return
                        if (resultCode != Activity.RESULT_OK) error = when (resultCode) {
                            SmsManager.RESULT_ERROR_NO_SERVICE -> "통신 서비스가 없습니다."
                            SmsManager.RESULT_ERROR_RADIO_OFF -> "비행기 모드인지 확인하세요."
                            else -> "보내지 못했습니다 (오류 $resultCode)."
                        }
                        left--
                        if (left <= 0) {
                            try { ctx.unregisterReceiver(this) } catch (e: Exception) { }
                            if (cont.isActive) cont.resume(error ?: "")
                        }
                    }
                }
                ContextCompat.registerReceiver(ctx, receiver, IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
                cont.invokeOnCancellation { try { ctx.unregisterReceiver(receiver) } catch (e: Exception) { } }
                val sent = ArrayList<PendingIntent>()
                for (n in parts.indices) {
                    val intent = Intent(ACTION).setPackage(ctx.packageName).putExtra("token", token)
                    sent.add(PendingIntent.getBroadcast(ctx, token * 100 + n, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT))
                }
                try {
                    if (parts.size > 1) sms.sendMultipartTextMessage(number, null, parts, sent, null)
                    else sms.sendTextMessage(number, null, text, sent[0], null)
                } catch (e: Exception) {
                    try { ctx.unregisterReceiver(receiver) } catch (x: Exception) { }
                    if (cont.isActive) cont.resume("보내지 못했습니다: ${e.javaClass.simpleName}")
                }
            }
        }
        return when (result) {
            null -> "보낸 결과를 확인하지 못했습니다. 폰의 메시지 앱에서 확인하세요."
            "" -> null
            else -> result
        }
    }
}
