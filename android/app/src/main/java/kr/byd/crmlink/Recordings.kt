package kr.byd.crmlink

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.provider.CallLog
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.math.abs

/**
 * Call summaries: the Mac lists the calls it wants (customer, family/acquaintance and
 * likely-consultation numbers). Only those recordings are read and uploaded; every
 * other recording on the phone stays untouched.
 */
object Recordings {
    private const val PER_RUN = 12

    private class Audio(val id: Long, val name: String, val added: Long, val modified: Long, val durationMs: Long, val size: Long)
    private class Call(val number: String, val start: Long, val seconds: Long)

    private fun can(ctx: Context, p: String) = ctx.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED

    fun run(ctx: Context, api: Api) {
        val audioPerm = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
        if (!can(ctx, audioPerm) || !can(ctx, Manifest.permission.READ_CALL_LOG)) return
        val wanted = api.get("/m/recordings/wanted", 8000)
        if (!wanted.optBoolean("enabled")) return
        val items = wanted.optJSONArray("items") ?: return
        if (items.length() == 0) return
        val files = audioFiles(ctx)
        val missing = JSONArray()
        var sent = 0
        val used = HashSet<Long>()
        for (i in 0 until items.length()) {
            if (sent >= PER_RUN) break
            val sourceId = items.getJSONObject(i).optString("source_id")
            val callId = sourceId.removePrefix("call:").toLongOrNull() ?: continue
            val call = callById(ctx, callId)
            if (call == null) { missing.put(sourceId); continue }
            val f = match(call, files.filter { it.id !in used })
            if (f == null) {
                // The recorder may still be writing a call that just ended.
                if (System.currentTimeMillis() - (call.start + call.seconds * 1000) > 15 * 60_000L) missing.put(sourceId)
                continue
            }
            val uri = ContentUris.withAppendedId(MediaStore.Audio.Media.EXTERNAL_CONTENT_URI, f.id)
            val ext = f.name.substringAfterLast('.', "m4a").lowercase()
            val input = ctx.contentResolver.openInputStream(uri) ?: continue
            try {
                api.upload("/m/recordings/upload", mapOf("X-Source-Id" to sourceId, "X-Audio-Ext" to ext), f.size, input)
                used.add(f.id); sent++
            } catch (e: ApiException) {
                if (e.code == 401) throw e
                if (e.code == 400) missing.put(sourceId)   // e.g. unsupported format: stop asking
            }
        }
        if (missing.length() > 0) api.post("/m/recordings/missing", JSONObject().put("source_ids", missing), 8000)
    }

    private fun callById(ctx: Context, id: Long): Call? =
        ctx.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls.NUMBER, CallLog.Calls.DATE, CallLog.Calls.DURATION),
            "${CallLog.Calls._ID} = ?", arrayOf(id.toString()), null,
        )?.use { c -> if (c.moveToFirst()) Call(c.getString(0) ?: "", c.getLong(1), c.getLong(2)) else null }

    private fun audioFiles(ctx: Context): List<Audio> {
        val out = ArrayList<Audio>()
        val since = System.currentTimeMillis() / 1000 - 400L * 86400
        ctx.contentResolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.RELATIVE_PATH,
                MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.DATE_MODIFIED, MediaStore.MediaColumns.DURATION,
                MediaStore.MediaColumns.SIZE),
            "${MediaStore.MediaColumns.DATE_ADDED} >= ?", arrayOf(since.toString()), null,
        )?.use { c ->
            while (c.moveToNext()) {
                val path = (c.getString(2) ?: "").lowercase()
                if (!(path.contains("call") || path.contains("record") || path.contains("tphone") || path.contains("통화"))) continue
                if (path.contains("voice recorder")) continue
                out.add(Audio(c.getLong(0), c.getString(1) ?: "", c.getLong(3), c.getLong(4), c.getLong(5), c.getLong(6)))
            }
        }
        return out
    }

    private val stamp = Regex("(20\\d{2}|\\d{2})[-_.]?(\\d{2})[-_.]?(\\d{2})[-_ .]?(\\d{2})[-_.]?(\\d{2})[-_.]?(\\d{2})")
    private val phoneLike = Regex("0\\d{8,10}|82\\d{9,10}")

    private fun nameTime(name: String): Long? {
        val m = stamp.find(name) ?: return null
        val (y, mo, d, h, mi, s) = m.destructured
        return try {
            val year = if (y.length == 2) 2000 + y.toInt() else y.toInt()
            LocalDateTime.of(year, mo.toInt(), d.toInt(), h.toInt(), mi.toInt(), s.toInt())
                .atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
        } catch (e: Exception) { null }
    }

    private fun digits(s: String) = s.filter { it.isDigit() }

    /** Pick the recording of this call by time (file name stamp or save time) and length. */
    private fun match(call: Call, files: List<Audio>): Audio? {
        val end = call.start + call.seconds * 1000
        val myDigits = digits(call.number).takeLast(8)
        var best: Audio? = null
        var bestScore = Long.MAX_VALUE
        for (f in files) {
            val inName = phoneLike.findAll(digits(f.name.replace(stamp, ""))).map { it.value.takeLast(8) }.toList()
            if (inName.isNotEmpty() && myDigits.length == 8 && myDigits !in inName) continue
            val t = nameTime(f.name)
            val diff = if (t != null) {
                if (t in call.start - 60_000..end + 60_000) minOf(abs(t - call.start), abs(t - end)) else continue
            } else {
                val saved = maxOf(f.modified, f.added) * 1000
                if (saved in call.start..end + 180_000) abs(saved - end) else continue
            }
            if (f.durationMs > 0 && call.seconds > 0) {
                val gap = abs(f.durationMs - call.seconds * 1000)
                if (gap > maxOf(25_000L, call.seconds * 200)) continue
                if (diff + gap / 4 >= bestScore) continue
                bestScore = diff + gap / 4
            } else {
                if (diff >= bestScore) continue
                bestScore = diff
            }
            best = f
        }
        return best
    }
}
