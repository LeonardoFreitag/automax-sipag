package br.com.housetech.automax.sipag.bridge

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.ContextCompat
import br.com.housetech.automax.sipag.MainActivity
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/** Serviços do aparelho que o JS precisa: modelo, trazer o app à frente, serviço em primeiro plano, diagnóstico. */
class SipagHostModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "SipagHost"

  @ReactMethod
  fun getDeviceInfo(promise: Promise) {
    val pkg = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
    @Suppress("DEPRECATION")
    val versionCode = if (Build.VERSION.SDK_INT >= 28) pkg.longVersionCode.toInt() else pkg.versionCode
    promise.resolve(Arguments.createMap().apply {
      putString("manufacturer", Build.MANUFACTURER ?: "")
      putString("model", Build.MODEL ?: "")
      putString("brand", Build.BRAND ?: "")
      putString("device", Build.DEVICE ?: "")
      putInt("sdkInt", Build.VERSION.SDK_INT)
      putString("packageName", ctx.packageName)
      putString("versionName", pkg.versionName ?: "")
      putInt("versionCode", versionCode)
    })
  }

  /**
   * Traz a MainActivity para frente (a lib X990 exige Activity em primeiro plano).
   * Android 10+ restringe abrir Activity a partir do segundo plano: funciona com a
   * permissão "Sobrepor a outros apps" (SYSTEM_ALERT_WINDOW) concedida pelo TMS/lojista,
   * ou quando o app já é o lançador do quiosque.
   */
  @ReactMethod
  fun bringToFront(promise: Promise) {
    try {
      val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
      val task = am.appTasks.firstOrNull()
      if (task != null) {
        task.moveToFront()
      } else {
        ctx.startActivity(
          Intent(ctx, MainActivity::class.java).addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP,
          ),
        )
      }
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun startKeepAlive(title: String, text: String, promise: Promise) {
    try {
      val intent = Intent(ctx, KeepAliveService::class.java)
        .putExtra(KeepAliveService.EXTRA_TITLE, title)
        .putExtra(KeepAliveService.EXTRA_TEXT, text)
      ContextCompat.startForegroundService(ctx, intent)
      promise.resolve(null)
    } catch (t: Throwable) {
      promise.reject("KEEPALIVE", t.message, t)
    }
  }

  @ReactMethod
  fun updateKeepAlive(text: String, promise: Promise) {
    KeepAliveService.update(ctx, text)
    promise.resolve(null)
  }

  @ReactMethod
  fun stopKeepAlive(promise: Promise) {
    ctx.stopService(Intent(ctx, KeepAliveService::class.java))
    promise.resolve(null)
  }

  /** Android 11+: "Gerenciar todos os arquivos" — a lib X990 lê o resultado em Documents/operation_result.json. */
  @ReactMethod
  fun hasAllFilesAccess(promise: Promise) {
    promise.resolve(Build.VERSION.SDK_INT < Build.VERSION_CODES.R || Environment.isExternalStorageManager())
  }

  @ReactMethod
  fun openAllFilesAccessSettings(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return promise.resolve(false)
    val flags = Intent.FLAG_ACTIVITY_NEW_TASK
    try {
      ctx.startActivity(
        Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:${ctx.packageName}")).addFlags(flags),
      )
      promise.resolve(true)
    } catch (_: Throwable) {
      try {
        ctx.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION).addFlags(flags))
        promise.resolve(true)
      } catch (_: Throwable) {
        promise.resolve(false)
      }
    }
  }

  @ReactMethod
  fun describeSdk(promise: Promise) {
    val sb = StringBuilder()
    sb.append("Aparelho: ${Build.MANUFACTURER} ${Build.MODEL} (API ${Build.VERSION.SDK_INT})\n\n")
    sb.append("== API X990 ==\n").append(SdkReflect.describeAll(ctx, listOf("apix990", "x990")))
    sb.append("\n== POS7 ==\n").append(SdkReflect.describeAll(ctx, listOf("pos7")))
    promise.resolve(sb.toString())
  }
}
