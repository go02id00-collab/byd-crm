package kr.byd.crmlink

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.RemoteInput

class NoteReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(Sync.KEY_NOTE)?.toString()?.trim()
        val customer = intent.getStringExtra("customer_id")
        if (!text.isNullOrBlank() && customer != null) {
            Prefs(ctx).addNote(customer, text)
            Sync.now(ctx)
        }
        NotificationManagerCompat.from(ctx).cancel(intent.getIntExtra("notification_id", 0))
    }
}

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED) Sync.schedule(ctx)
    }
}
