package br.com.housetech.automax.sipag.bridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import br.com.housetech.automax.sipag.MainActivity
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import br.com.housetech.automax.sipag.R

/**
 * Serviço em primeiro plano mínimo: mantém o processo e o JS do laço de fila
 * vivos com a tela apagada ou outro app na frente, com notificação fixa.
 *
 * O React Native pausa os temporizadores do JS quando a Activity sai da frente,
 * a não ser que exista uma tarefa headless ativa. Por isso o serviço mantém a
 * tarefa "AutoMaxSipagKeepAlive" (registrada em index.js), que nunca termina:
 * sem ela o laço da fila para em segundo plano (visto no X990 em 08/12/2026).
 */
class KeepAliveService : HeadlessJsTaskService() {
  private var wakeLock: PowerManager.WakeLock? = null
  private var taskStarted = false

  /** Sem timeout e permitida com o app na frente: a tarefa dura enquanto o serviço existir. */
  override fun getTaskConfig(intent: Intent?): HeadlessJsTaskConfig? =
    HeadlessJsTaskConfig(TASK_NAME, Arguments.createMap(), 0, true)

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "AutoMax Sipag"
    val text = intent?.getStringExtra(EXTRA_TEXT) ?: "Aguardando venda no caixa"
    val notification = build(this, title, text)
    if (Build.VERSION.SDK_INT >= 29) {
      startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
    if (wakeLock == null) {
      val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
      wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AutoMaxSipag:fila").apply {
        setReferenceCounted(false)
        acquire()
      }
    }
    if (!taskStarted) {
      taskStarted = true
      try {
        super.onStartCommand(intent, flags, startId)
      } catch (t: Throwable) {
        taskStarted = false
        android.util.Log.e("AutoMaxSipag", "tarefa headless do laço de fila não iniciou", t)
      }
    }
    return START_STICKY
  }

  override fun onDestroy() {
    wakeLock?.let { if (it.isHeld) it.release() }
    wakeLock = null
    super.onDestroy()
  }

  companion object {
    const val EXTRA_TITLE = "title"
    const val EXTRA_TEXT = "text"
    const val TASK_NAME = "AutoMaxSipagKeepAlive"
    private const val CHANNEL_ID = "automax_sipag_fila"
    private const val NOTIFICATION_ID = 7031

    private fun build(ctx: Context, title: String, text: String): Notification {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL_ID) == null) {
        nm.createNotificationChannel(NotificationChannel(CHANNEL_ID, "Fila de pagamentos", NotificationManager.IMPORTANCE_LOW))
      }
      val open = PendingIntent.getActivity(
        ctx, 0, Intent(ctx, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0),
      )
      return NotificationCompat.Builder(ctx, CHANNEL_ID)
        .setContentTitle(title)
        .setContentText(text)
        .setSmallIcon(R.mipmap.ic_automax_launcher)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(open)
        .build()
    }

    fun update(ctx: Context, text: String) {
      val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      try { nm.notify(NOTIFICATION_ID, build(ctx, "AutoMax Sipag", text)) } catch (_: Throwable) {}
    }
  }
}
