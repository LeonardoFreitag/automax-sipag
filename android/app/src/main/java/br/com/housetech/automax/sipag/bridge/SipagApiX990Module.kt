package br.com.housetech.automax.sipag.bridge

import android.app.Activity
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

/**
 * API Sipag "apix990" (api-sipag-release_0.0.11.aar) — Gertec X990 Plus/Pro,
 * Ingenico DX8000, PAX A960.
 *
 *   TransactionInfo().initTransaction(activity, TransactionData, TransactionCallback)
 *   TransactionInfo().ReadLastOperationResultJson()
 *
 * O JS envia strings ("CREDITO", "PARCELADOLOJA", "CANCELTRANSACTION"…) que viram
 * os enums da lib aqui. O desfecho chega pelo callback (a lib lê um arquivo de
 * resposta) e é repassado ao JS pelo evento SipagTransactionResult.
 *
 * CONFERIR-SDK com o pacote v.9: nomes das propriedades do TransactionData
 * (PROP_*), nome do callback e do método de última transação. O botão
 * "Diagnóstico SDK" lista os nomes reais encontrados no APK.
 */
class SipagApiX990Module(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "SipagApiX990"

  private val hints = listOf("apix990", "x990")

  private fun cls(simple: String) = SdkReflect.findClass(ctx, simple, hints)

  @ReactMethod
  fun isAvailable(promise: Promise) {
    promise.resolve(cls("TransactionInfo") != null && cls("TransactionData") != null)
  }

  @ReactMethod
  fun describeSdk(promise: Promise) {
    promise.resolve(SdkReflect.describeAll(ctx, hints))
  }

  @ReactMethod
  fun startTransaction(request: ReadableMap, promise: Promise) {
    val requestId = request.getString("requestId") ?: return promise.reject("BAD_REQUEST", "requestId ausente")
    val activity: Activity = currentActivity
      ?: return promise.reject("NO_ACTIVITY", "App em segundo plano: a lib Sipag exige uma Activity em primeiro plano")
    val infoCls = cls("TransactionInfo") ?: return promise.reject("SDK_NOT_INSTALLED", "api-sipag (TransactionInfo) não encontrada no APK")
    val dataCls = cls("TransactionData") ?: return promise.reject("SDK_NOT_INSTALLED", "api-sipag (TransactionData) não encontrada no APK")

    val data: Any
    try {
      data = buildTransactionData(dataCls, request.toHashMap(), activity.packageName)
    } catch (t: Throwable) {
      Log.e(TAG, "TransactionData", t)
      return promise.reject("SDK_SIGNATURE", "Falha ao montar TransactionData: ${t.message}\n${SdkReflect.describe(dataCls)}", t)
    }

    val init = SdkReflect.findMethod(infoCls, "initTransaction", 3)
      ?: return promise.reject("SDK_SIGNATURE", "initTransaction(activity, data, callback) não encontrado\n${SdkReflect.describe(infoCls)}")
    val callbackType = init.parameterTypes[2]
    var delivered = false
    val callback = SdkReflect.callbackProxy(callbackType) { method, args ->
      Log.i(TAG, "callback $method (${args.size} args)")
      if (!delivered) {
        delivered = true
        TransactionEvents.emit(ctx, requestId, TransactionEvents.argsToRaw(args), null, method)
      }
    }

    activity.runOnUiThread {
      try {
        val info = SdkReflect.instantiate(infoCls, activity, ctx)
        init.invoke(info, activity, data, callback)
        promise.resolve(null)
      } catch (t: Throwable) {
        val cause = (t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t
        Log.e(TAG, "initTransaction", cause)
        promise.reject("SDK_ERROR", "initTransaction falhou: ${cause.message ?: cause.javaClass.simpleName}", cause)
      }
    }
  }

  private fun buildTransactionData(dataCls: Class<*>, req: HashMap<String, Any?>, packageName: String): Any {
    val data = SdkReflect.instantiate(dataCls)
    val missing = ArrayList<String>()
    fun put(prop: String, value: Any?) {
      if (value == null) return
      if (!SdkReflect.setProp(data, prop, value)) missing.add(prop)
    }

    put(PROP_PARTNER_ID, req["idTransactionPartinner"])
    put(PROP_AMOUNT, req["amount"])
    put(PROP_PACKAGE, packageName)
    put(PROP_RECEIPT, req["receipt"] ?: true)
    put(PROP_PIX_ID, req["pixId"])
    put(PROP_PRODUCT, req["product"])
    put(PROP_TYPE, req["typeTransaction"])

    val creditType = req["creditType"] as? String
    if (creditType != null) {
      val ciType = SdkReflect.propType(dataCls, PROP_CREDIT_INFO)
        ?: cls("CreditInfo")
        ?: throw IllegalStateException("CreditInfo não encontrado")
      val enumType = ciType.declaredConstructors.flatMap { it.parameterTypes.toList() }.firstOrNull { it.isEnum }
        ?: cls("CREDITTYPE")
        ?: throw IllegalStateException("enum CREDITTYPE não encontrado")
      val enumValue = SdkReflect.coerce(creditType, enumType)
      val installments = (req["installments"] as? Number)?.toInt() ?: 1
      put(PROP_CREDIT_INFO, SdkReflect.construct(ciType, listOf(enumValue, installments)))
    }

    if (missing.isNotEmpty()) {
      throw IllegalStateException("Propriedades não aceitas pelo TransactionData: ${missing.joinToString()}")
    }
    return data
  }

  @ReactMethod
  fun getLastTransaction(promise: Promise) {
    try {
      val infoCls = cls("TransactionInfo") ?: return promise.resolve(null)
      val m = SdkReflect.findMethod(infoCls, "ReadLastOperationResultJson")
        ?: return promise.reject("SDK_SIGNATURE", "ReadLastOperationResultJson não encontrado\n${SdkReflect.describe(infoCls)}")
      val activity = currentActivity
      val target = if (java.lang.reflect.Modifier.isStatic(m.modifiers)) null else SdkReflect.instantiate(infoCls, *listOfNotNull(activity, ctx).toTypedArray())
      val args = m.parameterTypes.map { t ->
        when {
          activity != null && t.isInstance(activity) -> activity
          t.isInstance(ctx) -> ctx
          else -> null
        }
      }.toTypedArray()
      val result = m.invoke(target, *args)
      promise.resolve(result?.let { SdkReflect.toJsonString(it) })
    } catch (t: Throwable) {
      val cause = (t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t
      promise.reject("SDK_ERROR", "ReadLastOperationResultJson falhou: ${cause.message}", cause)
    }
  }

  @ReactMethod
  fun getLibVersion(promise: Promise) {
    try {
      val infoCls = cls("TransactionInfo") ?: return promise.resolve(null)
      val m = SdkReflect.findMethod(infoCls, "getLibVersion") ?: return promise.resolve(null)
      val target = if (java.lang.reflect.Modifier.isStatic(m.modifiers)) null else SdkReflect.instantiate(infoCls, ctx)
      val args = m.parameterTypes.map { if (it.isInstance(ctx)) ctx else currentActivity }.toTypedArray()
      promise.resolve(m.invoke(target, *args)?.toString())
    } catch (t: Throwable) {
      promise.resolve(null)
    }
  }

  companion object {
    private const val TAG = "SipagApiX990"
    // CONFERIR-SDK: nomes das propriedades do TransactionData (doc "Integração X990 Plus e Pro DX8000 A960 SIPAG 2.0").
    const val PROP_PARTNER_ID = "idTransactionPartinner"
    const val PROP_PRODUCT = "product"
    const val PROP_AMOUNT = "amount"
    const val PROP_CREDIT_INFO = "creditInfo"
    const val PROP_TYPE = "typeTransaction"
    const val PROP_PACKAGE = "packageName"
    const val PROP_RECEIPT = "receipt"
    const val PROP_PIX_ID = "pixId"
  }
}
