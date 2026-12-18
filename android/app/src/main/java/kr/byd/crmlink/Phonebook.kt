package kr.byd.crmlink

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.provider.MediaStore
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/** Reads the phone's own contacts and audio files. Names leave the phone only when they contain a CRM customer's name. */
object Phonebook {
    private val saved = ConcurrentHashMap<String, Boolean>()

    private fun can(ctx: Context, permission: String) = ctx.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    /** Whether the number is saved in the phone's contacts; null when contacts can't be read. */
    fun isSaved(ctx: Context, number: String?): Boolean? {
        if (!can(ctx, Manifest.permission.READ_CONTACTS)) return null
        val n = normalizeNumber(number)
        if (n.isBlank()) return null
        return saved.getOrPut(n) {
            val uri = Uri.withAppendedPath(ContactsContract.PhoneLookup.CONTENT_FILTER_URI, Uri.encode(n))
            try {
                ctx.contentResolver.query(uri, arrayOf(ContactsContract.PhoneLookup._ID), null, null, null)?.use { it.count > 0 } ?: false
            } catch (e: Exception) { false }
        }
    }

    fun clearCache() = saved.clear()

    /** Contacts like "김민지고객남편(김희건)": name contains a customer's name, number is not already known. */
    fun hints(ctx: Context): JSONArray {
        val out = JSONArray()
        if (!can(ctx, Manifest.permission.READ_CONTACTS)) return out
        val owners = Customers.owners(ctx)
        if (owners.isEmpty()) return out
        val seen = HashSet<String>()
        ctx.contentResolver.query(
            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,
            arrayOf(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME, ContactsContract.CommonDataKinds.Phone.NUMBER),
            null, null, null,
        )?.use { c ->
            while (c.moveToNext()) {
                val name = c.getString(0)?.trim().orEmpty()
                val number = normalizeNumber(c.getString(1))
                if (name.isEmpty() || number.length < 9 || !seen.add(number)) continue
                if (Customers.find(ctx, number) != null) continue
                val compact = name.replace(" ", "")
                val ids = owners.filter { compact.contains(it.name.replace(" ", "")) }
                    .map { it.id }.distinct().take(5)
                if (ids.isEmpty()) continue
                out.put(JSONObject().put("number", number).put("contact_name", name).put("customer_ids", JSONArray(ids)))
            }
        }
        return out
    }

    /** Where audio files sit (folder, count, newest), to find call recordings. File names are not sent. */
    fun recordingFolders(ctx: Context): JSONArray {
        val out = JSONArray()
        val perm = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO else Manifest.permission.READ_EXTERNAL_STORAGE
        if (!can(ctx, perm)) return out
        val groups = HashMap<String, Pair<Int, Long>>()
        ctx.contentResolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            arrayOf(MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.DATE_ADDED, MediaStore.MediaColumns.OWNER_PACKAGE_NAME),
            null, null, null,
        )?.use { c ->
            while (c.moveToNext()) {
                val path = (c.getString(0) ?: "?") + " [" + (c.getString(2) ?: "") + "]"
                val added = c.getLong(1)
                val (n, newest) = groups[path] ?: (0 to 0L)
                groups[path] = (n + 1) to maxOf(newest, added)
            }
        }
        for ((path, v) in groups.entries.sortedByDescending { it.value.second }.take(40)) {
            out.put(JSONObject().put("folder", path).put("count", v.first).put("newest", v.second))
        }
        return out
    }
}
