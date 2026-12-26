package com.localservers.panel

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

// Keeps the panel (node) alive while the app is in the background or the screen is off.
class PanelService : Service() {

    private var lock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        startForegroundCompat()
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LocalServers::panel").apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (e: Exception) {
            // ignore
        }
        Thread {
            if (!PanelRuntime.start(applicationContext)) {
                notify("Panel did not start", PanelRuntime.lastError)
            }
        }.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            PanelRuntime.stop()
            stopSelf()
            return START_NOT_STICKY
        }
        return START_STICKY
    }

    private fun channel(): String {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val id = "panel"
            val nm = getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(id) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(id, "Panel", NotificationManager.IMPORTANCE_LOW)
                )
            }
            return id
        }
        return ""
    }

    private fun notification(title: String, text: String): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, PanelService::class.java).setAction("stop"),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, channel())
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return b.setContentTitle(title)
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentIntent(open)
            .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop", stop)
            .setOngoing(true)
            .build()
    }

    private fun startForegroundCompat() {
        val n = notification(getString(R.string.notif_title), getString(R.string.notif_text))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(1, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(1, n)
        }
    }

    private fun notify(title: String, text: String) {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm.notify(2, notification(title, text))
        } catch (e: Exception) {
            // ignore
        }
    }

    override fun onDestroy() {
        try {
            lock?.release()
        } catch (e: Exception) {
            // ignore
        }
        super.onDestroy()
    }
}
