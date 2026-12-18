package kr.byd.crmlink

import android.app.Application

class CrmLinkApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Sync.channels(this)
        if (Prefs(this).paired) Sync.schedule(this)
    }
}
