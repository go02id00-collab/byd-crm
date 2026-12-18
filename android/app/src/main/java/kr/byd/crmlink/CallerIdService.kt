package kr.byd.crmlink

import android.app.PendingIntent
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
                Customers.find(this, number)?.let { show(it) }
            }
        } finally {
            respondToCall(details, CallScreeningService.CallResponse.Builder().build())
        }
    }

    private fun show(c: Customer) {
        val nm = NotificationManagerCompat.from(this)
        if (!nm.areNotificationsEnabled()) return
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(this, Sync.CH_CALLER)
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
