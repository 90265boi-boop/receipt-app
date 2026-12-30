package com.receiptsim.app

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
import android.os.PowerManager
import androidx.core.app.NotificationCompat

/**
 * 应用内更新的后台保活服务：
 * 用户点击「下载并安装」后启动，显示进度通知并持有短时唤醒锁，
 * 这样切到后台或锁屏时下载线程不会被系统挂起 / 回收；下载结束或失败后停止。
 */
class UpdateDownloadService : Service() {
  companion object {
    const val CHANNEL_ID = "receipt_update_download"
    const val NOTIF_ID = 4201
    const val READY_NOTIF_ID = 4202

    @Volatile
    var instance: UpdateDownloadService? = null

    fun ensureChannel(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (nm.getNotificationChannel(CHANNEL_ID) != null) return
      val channel =
        NotificationChannel(CHANNEL_ID, "应用更新下载", NotificationManager.IMPORTANCE_LOW).apply {
          description = "显示小票机更新包的下载进度"
          setShowBadge(false)
        }
      nm.createNotificationChannel(channel)
    }
  }

  private var wakeLock: PowerManager.WakeLock? = null
  private lateinit var nm: NotificationManager

  override fun onCreate() {
    super.onCreate()
    instance = this
    nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    ensureChannel(this)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val version = intent?.getStringExtra("version").orEmpty()
    val text = if (version.isNotEmpty()) "正在下载 v$version 更新包" else "正在下载更新包"
    val notification = buildNotification(0, text, ongoing = true)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIF_ID, notification)
    }
    if (wakeLock == null) {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock =
        pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "receiptsim:update-download").apply {
          setReferenceCounted(false)
          // 最多持有 20 分钟，避免异常情况下一直耗电
          acquire(20 * 60 * 1000L)
        }
    }
    return START_NOT_STICKY
  }

  fun updateProgress(pct: Int, text: String) {
    try {
      nm.notify(NOTIF_ID, buildNotification(pct, text, ongoing = true))
    } catch (_: Exception) {
      /* 通知更新失败不影响下载 */
    }
  }

  private fun buildNotification(pct: Int, text: String, ongoing: Boolean): Notification {
    val openIntent =
      Intent(this, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
      }
    val pending =
      PendingIntent.getActivity(
        this,
        0,
        openIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setContentTitle("小票机更新")
      .setContentText(text)
      .setContentIntent(pending)
      .setOnlyAlertOnce(true)
      .setOngoing(ongoing)
      .setProgress(100, pct.coerceIn(0, 100), false)
      .build()
  }

  override fun onDestroy() {
    instance = null
    wakeLock?.let {
      if (it.isHeld) it.release()
    }
    wakeLock = null
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null
}
