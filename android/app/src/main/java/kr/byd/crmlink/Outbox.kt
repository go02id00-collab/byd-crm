package kr.byd.crmlink

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import org.json.JSONArray
import org.json.JSONObject

/** Texts prepared on the Mac. Shown on the phone; sent only when the user taps send. */
object Outbox {
    private fun prefs(ctx: Context) = ctx.getSharedPreferences("outbox", Context.MODE_PRIVATE)

    fun items(ctx: Context): List<JSONObject> {
        val arr = JSONArray(prefs(ctx).getString("items", "[]"))
        val done = prefs(ctx).getStringSet("done", emptySet()).orEmpty()
        return (0 until arr.length()).map { arr.getJSONObject(it) }.filter { it.optString("id") !in done }
    }

    /** Remember a result locally (so the item disappears now) and queue it for the Mac. */
    fun finish(ctx: Context, id: String, ok: Boolean, error: String?) {
        val p = prefs(ctx)
        val results = JSONArray(p.getString("results", "[]"))
        results.put(JSONObject().put("id", id).put("ok", ok).put("error", error ?: JSONObject.NULL))
        p.edit().putStringSet("done", p.getStringSet("done", emptySet()).orEmpty() + id)
            .putString("results", results.toString()).apply()
    }

    fun sync(ctx: Context, api: Api) {
        val p = prefs(ctx)
        val results = JSONArray(p.getString("results", "[]"))
        val left = JSONArray()
        for (i in 0 until results.length()) {
            val r = results.getJSONObject(i)
            try { api.post("/m/outbox/result", r) } catch (e: ApiException) { if (e.code == 401) throw e; if (e.code >= 500) left.put(r) } catch (e: Exception) { left.put(r) }
        }
        p.edit().putString("results", left.toString()).apply()
        val items = api.get("/m/outbox", 8000).optJSONArray("items") ?: JSONArray()
        val ids = (0 until items.length()).map { items.getJSONObject(it).optString("id") }.toSet()
        val done = p.getStringSet("done", emptySet()).orEmpty().filter { it in ids }.toSet()
        val notified = p.getStringSet("notified", emptySet()).orEmpty()
        p.edit().putString("items", items.toString()).putStringSet("done", done).putStringSet("notified", notified + ids).apply()
        val fresh = ids - notified - done
        if (fresh.isNotEmpty()) notify(ctx, ids.size - done.size)
    }

    private fun notify(ctx: Context, count: Int) {
        val nm = NotificationManagerCompat.from(ctx)
        if (!nm.areNotificationsEnabled()) return
        val open = PendingIntent.getActivity(ctx, 7001, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val n = NotificationCompat.Builder(ctx, Sync.CH_MEMO)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("보낼 문자 ${count}건이 준비됐어요")
            .setContentText("눌러서 내용을 확인하고 보내세요")
            .setContentIntent(open)
            .setAutoCancel(true)
            .build()
        try { nm.notify(7001, n) } catch (e: SecurityException) { }
    }
}
