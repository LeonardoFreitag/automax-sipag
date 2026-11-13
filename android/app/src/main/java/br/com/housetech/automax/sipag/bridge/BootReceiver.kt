package br.com.housetech.automax.sipag.bridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import br.com.housetech.automax.sipag.MainActivity

/** Abre o app ao terminar o boot da maquineta (o JS sobe o serviço e o laço da fila). */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED && intent.action != "android.intent.action.QUICKBOOT_POWERON") return
    try {
      context.startActivity(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: Throwable) {
    }
  }
}
