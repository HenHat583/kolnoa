package com.kolnoa.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import com.kolnoa.app.data.Store
import com.kolnoa.app.data.str
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

/** Keeps the process (and the on-device engine that records) alive while recordings are scheduled or running. */
class RecordingService : Service() {
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val nm = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null)
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Recordings", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        @Suppress("DEPRECATION")
        val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
        val n = b.setSmallIcon(R.drawable.ic_stat_rec).setContentTitle("Kolnoa")
            .setContentText(intent?.getStringExtra("text") ?: "Recording").setContentIntent(open).setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 29) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC) else startForeground(1, n)
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        private const val CHANNEL = "recordings"

        @Volatile private var poked = false
        /** A download just started: look again now, not in up to 30 s. */
        fun poke(ctx: Context) { poked = true }

        /** Watches the engine's recordings and downloads, and holds the foreground service while any is pending. */
        fun watch(ctx: Context) = Store.scope.launch {
            var on: String? = null
            while (true) {
                val pending = runCatching { Store.recordings().map { it as JsonObject }.filter { it.str("status") in setOf("scheduled", "recording") } }.getOrNull()
                val loading = runCatching { Store.downloads().any { it.str("status") == "downloading" } }.getOrDefault(false)
                if (pending != null) {
                    val text = when { pending.any { it.str("status") == "recording" } -> "Recording"; loading -> "Downloading"; pending.isNotEmpty() -> "Recording scheduled"; else -> null }
                    if (text != on) {
                        val i = Intent(ctx, RecordingService::class.java).putExtra("text", text)
                        on = runCatching { if (text != null) { if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i) else ctx.startService(i) } else ctx.stopService(i); text }.getOrDefault(on)
                    }
                }
                for (k in 0 until (if (loading) 5 else 30)) { if (poked) break; delay(1000) }
                poked = false
            }
        }
    }
}
