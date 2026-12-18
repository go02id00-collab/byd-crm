package kr.byd.crmlink

import android.content.Context
import android.provider.CallLog
import android.provider.Telephony
import org.json.JSONObject
import java.time.Instant

/** Reads new call-log and SMS rows after the saved cursors, keeping only what may leave the phone. */
class Collector(private val ctx: Context, private val prefs: Prefs) {
    data class Batch(val items: List<JSONObject>, val callCursor: Long, val smsCursor: Long)
    data class RecentCall(val id: Long, val customer: Customer, val endedAt: Long)

    /** Per request; the Mac accepts at most 500 items and 2 MB, so stay well under both. */
    private val limit = 200

    fun collect(): Batch {
        val items = ArrayList<JSONObject>()
        var callCursor = prefs.callCursor
        var smsCursor = prefs.smsCursor
        val since = prefs.historySince

        ctx.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.DATE, CallLog.Calls.DURATION, CallLog.Calls.TYPE),
            "${CallLog.Calls._ID} > ? AND ${CallLog.Calls.DATE} >= ?",
            arrayOf(callCursor.toString(), since.toString()),
            "${CallLog.Calls._ID} ASC",
        )?.use { c ->
            while (items.size < limit && c.moveToNext()) {
                val id = c.getLong(0)
                callCursor = id
                val number = c.getString(1)
                val direction = when (c.getInt(4)) {
                    CallLog.Calls.INCOMING_TYPE, CallLog.Calls.ANSWERED_EXTERNALLY_TYPE -> "in"
                    CallLog.Calls.OUTGOING_TYPE -> "out"
                    CallLog.Calls.MISSED_TYPE, CallLog.Calls.VOICEMAIL_TYPE -> "missed"
                    CallLog.Calls.REJECTED_TYPE, CallLog.Calls.BLOCKED_TYPE -> "rejected"
                    else -> null
                } ?: continue
                if (normalizeNumber(number).isBlank() || Customers.isExcluded(ctx, number)) continue
                val o = JSONObject()
                    .put("source_id", "call:$id").put("channel", "call").put("direction", direction)
                    .put("number", number).put("at", Instant.ofEpochMilli(c.getLong(2)).toString())
                    .put("duration", c.getLong(3))
                if (Customers.find(ctx, number) == null) Phonebook.isSaved(ctx, number)?.let { o.put("saved_contact", it) }
                items.add(o)
            }
        }

        ctx.contentResolver.query(
            Telephony.Sms.CONTENT_URI,
            arrayOf(Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.DATE, Telephony.Sms.TYPE, Telephony.Sms.BODY),
            "${Telephony.Sms._ID} > ? AND ${Telephony.Sms.DATE} >= ?",
            arrayOf(smsCursor.toString(), since.toString()),
            "${Telephony.Sms._ID} ASC",
        )?.use { c ->
            while (items.size < limit && c.moveToNext()) {
                val id = c.getLong(0)
                smsCursor = id
                val direction = when (c.getInt(3)) {
                    Telephony.Sms.MESSAGE_TYPE_INBOX -> "in"
                    Telephony.Sms.MESSAGE_TYPE_SENT -> "out"
                    else -> null
                } ?: continue
                val number = c.getString(1)
                if (normalizeNumber(number).isBlank() || Customers.isExcluded(ctx, number)) continue
                val o = JSONObject()
                    .put("source_id", "sms:$id").put("channel", "sms").put("direction", direction)
                    .put("number", number).put("at", Instant.ofEpochMilli(c.getLong(2)).toString())
                // Message text leaves the phone only for CRM customers.
                if (Customers.find(ctx, number) != null) o.put("body", c.getString(4) ?: "")
                else Phonebook.isSaved(ctx, number)?.let { o.put("saved_contact", it) }
                items.add(o)
            }
        }
        return Batch(items, callCursor, smsCursor)
    }

    /** Customer calls that ended in the last 15 minutes and have not had a memo prompt yet. */
    fun recentCustomerCalls(): List<RecentCall> {
        val out = ArrayList<RecentCall>()
        val after = System.currentTimeMillis() - 15 * 60 * 1000
        ctx.contentResolver.query(
            CallLog.Calls.CONTENT_URI,
            arrayOf(CallLog.Calls._ID, CallLog.Calls.NUMBER, CallLog.Calls.DATE, CallLog.Calls.DURATION, CallLog.Calls.TYPE),
            "${CallLog.Calls._ID} > ? AND ${CallLog.Calls.DATE} >= ? AND ${CallLog.Calls.DURATION} > 0",
            arrayOf(prefs.notifiedCall.toString(), after.toString()),
            "${CallLog.Calls._ID} ASC",
        )?.use { c ->
            while (c.moveToNext()) {
                val customer = Customers.find(ctx, c.getString(1)) ?: continue
                out.add(RecentCall(c.getLong(0), customer, c.getLong(2) + c.getLong(3) * 1000))
            }
        }
        return out
    }
}
