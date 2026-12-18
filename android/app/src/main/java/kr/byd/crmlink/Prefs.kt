package kr.byd.crmlink

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Small settings store. Tokens and cursors only; customer data lives in the encrypted cache. */
class Prefs(context: Context) {
    private val p = context.getSharedPreferences("crmlink", Context.MODE_PRIVATE)

    var host: String? get() = p.getString("host", null); set(v) = p.edit().putString("host", v).apply()
    var port: Int get() = p.getInt("port", 8766); set(v) = p.edit().putInt("port", v).apply()
    var token: String? get() = p.getString("token", null); set(v) = p.edit().putString("token", v).apply()
    var serverId: String? get() = p.getString("server_id", null); set(v) = p.edit().putString("server_id", v).apply()
    var fingerprint: String? get() = p.getString("fingerprint", null); set(v) = p.edit().putString("fingerprint", v).apply()
    var callCursor: Long get() = p.getLong("call_cursor", 0); set(v) = p.edit().putLong("call_cursor", v).apply()
    var smsCursor: Long get() = p.getLong("sms_cursor", 0); set(v) = p.edit().putLong("sms_cursor", v).apply()
    var historySince: Long get() = p.getLong("history_since", 0); set(v) = p.edit().putLong("history_since", v).apply()
    var lastSync: Long get() = p.getLong("last_sync", 0); set(v) = p.edit().putLong("last_sync", v).apply()
    var lastError: String? get() = p.getString("last_error", null); set(v) = p.edit().putString("last_error", v).apply()
    var metaVersion: Int get() = p.getInt("meta_version", 0); set(v) = p.edit().putInt("meta_version", v).apply()
    var hintsHash: Int get() = p.getInt("hints_hash", 0); set(v) = p.edit().putInt("hints_hash", v).apply()
    var scanDay: Long get() = p.getLong("scan_day", 0); set(v) = p.edit().putLong("scan_day", v).apply()
    var notifiedCall: Long get() = p.getLong("notified_call", 0); set(v) = p.edit().putLong("notified_call", v).apply()

    val paired: Boolean get() = token != null && host != null

    /** Call-memo notes typed while away from the Mac's Wi-Fi. */
    fun pendingNotes(): MutableList<JSONObject> {
        val arr = JSONArray(p.getString("pending_notes", "[]"))
        return MutableList(arr.length()) { arr.getJSONObject(it) }
    }

    fun savePendingNotes(list: List<JSONObject>) {
        p.edit().putString("pending_notes", JSONArray(list).toString()).apply()
    }

    fun addNote(customerId: String, text: String) {
        val list = pendingNotes()
        list.add(JSONObject().put("customer_id", customerId).put("text", text))
        savePendingNotes(list)
    }

    fun clearConnection() {
        p.edit().remove("token").remove("server_id").remove("fingerprint").remove("host")
            .remove("call_cursor").remove("sms_cursor").remove("pending_notes").apply()
    }
}
