package br.com.housetech.automax.sipag.bridge

import android.app.Activity
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

/**
 * POS7 API (pos7api-release-v1090005.aar) — Sunmi P2. Assinaturas conferidas
 * com o .aar em 30/11/2026:
 *
 *   ger7.com.br.pos7api.POS7API(Context)
 *     .processTransaction(ParamIn, POS7API.Pos7apiCallback)  → onResult(ParamOut)
 *     .getLastTransactionResult(): ParamOut                  → resultado completo da última transação
 *     .getLastTransaction(): LastTransaction                 → só trsId + status
 *
 * Módulo genérico: o JS manda { propriedade: valor } e cada item é aplicado no
 * ParamIn pelo setter (trsType → setTrsType); o ParamOut volta serializado com
 * todos os getters (getResponse → response). Os nomes dos campos e os códigos
 * ficam em src/providers/pos7.ts.
 */
class SipagPos7Module(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "SipagPos7"

  private val hints = listOf("pos7")

  private fun apiClass(): Class<*>? =
    SdkReflect.findClass(ctx, "POS7API", hints, listOf("ger7.com.br.pos7api.POS7API"))
      ?: SdkReflect.findClassWithMethod(ctx, "processTransaction", hints, 2)

  private fun apiInstance(cls: Class<*>, activity: Activity?): Any? {
    val factory = cls.methods.firstOrNull {
      java.lang.reflect.Modifier.isStatic(it.modifiers) && it.name.equals("getInstance", true) && it.returnType == cls
    }
    if (factory != null) {
      val args = factory.parameterTypes.map { t -> if (activity != null && t.isInstance(activity)) activity else ctx }.toTypedArray()
      return factory.invoke(null, *args)
    }
    return SdkReflect.instantiate(cls, *listOfNotNull(activity, ctx).toTypedArray())
  }

  @ReactMethod
  fun isAvailable(promise: Promise) {
    promise.resolve(apiClass() != null)
  }

  @ReactMethod
  fun describeSdk(promise: Promise) {
    promise.resolve(SdkReflect.describeAll(ctx, hints))
  }

  @ReactMethod
  fun startTransaction(request: ReadableMap, promise: Promise) {
    val requestId = request.getString("requestId") ?: return promise.reject("BAD_REQUEST", "requestId ausente")
    val activity = currentActivity
    val cls = apiClass() ?: return promise.reject("SDK_NOT_INSTALLED", "pos7api (processTransaction) não encontrada no APK")
    val process = SdkReflect.findMethod(cls, "processTransaction", 2)!!
    val paramInType = process.parameterTypes[0]
    val callbackType = process.parameterTypes[1]

    val paramIn: Any
    try {
      paramIn = SdkReflect.instantiate(paramInType)
      val rejected = ArrayList<String>()
      for ((key, value) in request.toHashMap()) {
        if (key == "requestId" || value == null) continue
        if (!SdkReflect.setProp(paramIn, key, value)) rejected.add(key)
      }
      if (rejected.isNotEmpty()) {
        return promise.reject(
          "SDK_SIGNATURE",
          "ParamIn não aceitou: ${rejected.joinToString()}\n${SdkReflect.describe(paramInType)}",
        )
      }
    } catch (t: Throwable) {
      return promise.reject("SDK_SIGNATURE", "Falha ao montar ParamIn: ${t.message}", t)
    }

    var delivered = false
    val callback = SdkReflect.callbackProxy(callbackType) { method, args ->
      Log.i(TAG, "callback $method (${args.size} args)")
      if (!delivered) {
        delivered = true
        TransactionEvents.emit(ctx, requestId, TransactionEvents.argsToRaw(args), null, method)
      }
    }

    val run = Runnable {
      try {
        val api = apiInstance(cls, activity)
        process.invoke(api, paramIn, callback)
        promise.resolve(null)
      } catch (t: Throwable) {
        val cause = (t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t
        Log.e(TAG, "processTransaction", cause)
        promise.reject("SDK_ERROR", "processTransaction falhou: ${cause.message ?: cause.javaClass.simpleName}", cause)
      }
    }
    if (activity != null) activity.runOnUiThread(run) else run.run()
  }

  @ReactMethod
  fun getLastTransaction(promise: Promise) {
    try {
      val cls = apiClass() ?: return promise.resolve(null)
      // getLastTransactionResult() traz o ParamOut completo (resId, response, valor…);
      // getLastTransaction() só o id e o status — fica como reserva.
      val m = SdkReflect.findMethod(cls, "getLastTransactionResult", 0)
        ?: SdkReflect.findMethod(cls, "getLastTransaction")
        ?: return promise.resolve(null)
      val api = if (java.lang.reflect.Modifier.isStatic(m.modifiers)) null else apiInstance(cls, currentActivity)
      val callbackIndex = m.parameterTypes.indexOfFirst { it.isInterface && !it.isInstance(ctx) }
      if (callbackIndex >= 0) {
        // Variante assíncrona: getLastTransaction(callback)
        var done = false
        val cb = SdkReflect.callbackProxy(m.parameterTypes[callbackIndex]) { _, args ->
          if (!done) {
            done = true
            promise.resolve(TransactionEvents.argsToRaw(args))
          }
        }
        val args = m.parameterTypes.mapIndexed { i, t -> if (i == callbackIndex) cb else if (t.isInstance(ctx)) ctx else currentActivity }
        m.invoke(api, *args.toTypedArray())
        return
      }
      val args = m.parameterTypes.map { t -> if (t.isInstance(ctx)) ctx else currentActivity }.toTypedArray()
      promise.resolve(m.invoke(api, *args)?.let { SdkReflect.toJsonString(it) })
    } catch (t: Throwable) {
      val cause = (t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t
      promise.reject("SDK_ERROR", "getLastTransaction falhou: ${cause.message}", cause)
    }
  }

  @ReactMethod
  fun getLibVersion(promise: Promise) {
    try {
      apiClass() ?: return promise.resolve(null)
      // A versão da API fica em BuildConfig.API_VERSION_NAME ("1.09.0005").
      val buildConfig = Class.forName("ger7.com.br.pos7api.BuildConfig", false, ctx.classLoader)
      promise.resolve(buildConfig.getField("API_VERSION_NAME").get(null)?.toString())
    } catch (_: Throwable) {
      promise.resolve(null)
    }
  }

  companion object {
    private const val TAG = "SipagPos7"
  }
}
