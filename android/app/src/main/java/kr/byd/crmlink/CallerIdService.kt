package kr.byd.crmlink

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.telephony.TelephonyManager
import android.content.Intent
import android.telecom.Call
import android.telecom.CallScreeningService
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/** Never blocks a call. It only looks the number up and shows who the customer is. */
class CallerIdService : CallScreeningService() {
    override fun onScreenCall(details: Call.Details) {
        try {
            if (details.callDirection == Call.Details.DIRECTION_INCOMING) {
                val number = details.handle?.schemeSpecificPart
                Customers.find(this, number)?.let { CallerId.show(this, it) }
            }
        } finally {
            respondToCall(details, CallScreeningService.CallResponse.Builder().build())
        }
    }
}

/** Shows the customer card. Used by the screening service when it holds the role, and by the
 *  phone-state receiver otherwise, so it works next to T전화 or any other dialer. */
object CallerId {
    fun show(ctx: Context, c: Customer) {
        val nm = NotificationManagerCompat.from(ctx)
        if (!nm.areNotificationsEnabled()) return
        val open = PendingIntent.getActivity(ctx, 0, Intent(ctx, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(ctx, Sync.CH_CALLER)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("고객 전화 · ${c.name}")
            .setContentText(c.summary())
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setContentIntent(open)
            .setTimeoutAfter(90_000)
            .setAutoCancel(true)
            .build()
        try { nm.notify(7001, n) } catch (e: SecurityException) { }
    }
}

class PhoneStateReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        if (intent.getStringExtra(TelephonyManager.EXTRA_STATE) != TelephonyManager.EXTRA_STATE_RINGING) return
        @Suppress("DEPRECATION")
        val number = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER) ?: return
        val pending = goAsync()
        Thread {
            try { Customers.find(ctx, number)?.let { CallerId.show(ctx, it) } } finally { pending.finish() }
        }.start()
    }
}
