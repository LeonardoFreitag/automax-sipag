package br.com.housetech.automax.sipag.bridge

import android.app.Activity
import android.os.Build
import android.os.Environment
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap

/**
 * API Sipag "apix990" (api-sipag-release_0.0.11.aar) — Gertec X990 Plus/Pro,
 * Ingenico DX8000, PAX A960. Assinaturas conferidas com o .aar em 30/11/2026:
 *
 *   printx990.br.apix990.internal.TransactionInfo()
 *     .initTransaction(Activity, TransactionData, TransactionCallback)
 *     .onRequestPermissionsResult(Activity, Int, IntArray): Boolean
 *     .onHostActivityResume(Activity)
 *     .getSipag(Context): Boolean            // app Sipag instalado?
 *     .getLibVersion(): String
 *     .readLastOperationResultJson(Context): com.google.gson.JsonObject?
 *   …domain.dto.TransactionData(IdTransactionPartinner: Int?, product: PRODUCT?,
 *       amount: String?, creditType: CreditInfo?, typeTransaction: TypeTransaction,
 *       pixId: String?, pixReprinter: Boolean, packageName: String, receipt: Boolean?)
 *   …domain.dto.CreditInfo(type: String, installments: Int?)
 *   …domain.callbacks.TransactionCallback.onTransactionResult(String)
 *
 * O JS envia strings ("CREDITO", "PARCELADOLOJA", "CANCELTRANSACTION"…) que viram
 * os enums da lib aqui. A lib abre o app Sipag por Intent e lê o desfecho em
 * Documents/operation_result.json; o JSON chega pelo callback e é repassado ao
 * JS pelo evento SipagTransactionResult.
 *
 * A lib guarda a transação pendente na própria instância quando precisa pedir
 * permissão, por isso a instância de TransactionInfo é única e a MainActivity
 * repassa onResume/onRequestPermissionsResult (ver companion).
 */
class SipagApiX990Module(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName() = "SipagApiX990"

  private val hints = listOf("apix990", "x990")

  private fun cls(simple: String, fqn: String) = SdkReflect.findClass(ctx, simple, hints, listOf(fqn))
  private fun infoClass() = cls("TransactionInfo", FQN_INFO)
  private fun dataClass() = cls("TransactionData", FQN_DATA)

  @ReactMethod
  fun isAvailable(promise: Promise) {
    promise.resolve(infoClass() != null && dataClass() != null)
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
    val infoCls = infoClass() ?: return promise.reject("SDK_NOT_INSTALLED", "api-sipag (TransactionInfo) não encontrada no APK")
    val dataCls = dataClass() ?: return promise.reject("SDK_NOT_INSTALLED", "api-sipag (TransactionData) não encontrada no APK")

    // Sem esta permissão a lib abre as Configurações e NÃO chama o callback: falha rápido aqui.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager()) {
      return promise.reject(
        "STORAGE_PERMISSION",
        "Falta a permissão \"Gerenciar todos os arquivos\" (a lib Sipag lê o resultado em Documents)",
      )
    }

    val info: Any
    val data: Any
    try {
      info = sharedInfo(infoCls)
      data = buildTransactionData(dataCls, request.toHashMap(), activity.packageName)
    } catch (t: Throwable) {
      val cause = (t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t
      Log.e(TAG, "TransactionData", cause)
      return promise.reject("SDK_SIGNATURE", "Falha ao montar TransactionData: ${cause.message}\n${SdkReflect.describe(dataCls)}", cause)
    }

    // Sem o app de pagamento a lib só mostra um Toast e também não chama o callback.
    val sipagInstalled = try {
      SdkReflect.findMethod(infoCls, "getSipag", 1)?.invoke(info, ctx) as? Boolean
    } catch (_: Throwable) {
      null
    }
    if (sipagInstalled == false) {
      return promise.reject("SIPAG_APP_MISSING", "App de pagamento Sipag não encontrado nesta maquineta")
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
        init.invoke(info, activity, data, callback)
        promise.resolve(null)
      } catch (t: Throwable) {
        val cause = (t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t
        Log.e(TAG, "initTransaction", cause)
        promise.reject("SDK_ERROR", "initTransaction falhou: ${cause.message ?: cause.javaClass.simpleName}", cause)
      }
    }
  }

  /** Monta o TransactionData pelo construtor completo (9 parâmetros), na ordem da lib. */
  private fun buildTransactionData(dataCls: Class<*>, req: HashMap<String, Any?>, packageName: String): Any {
    val typeTransaction = req["typeTransaction"] as? String
      ?: throw IllegalStateException("typeTransaction ausente")

    val creditType = req["creditType"] as? String
    val creditInfo = if (creditType != null) {
      val ciCls = cls("CreditInfo", FQN_CREDIT_INFO) ?: throw IllegalStateException("CreditInfo não encontrado")
      // CreditInfo(type: String, installments: Int?) — o tipo é o NOME do enum CREDITTYPE.
      SdkReflect.construct(ciCls, listOf(creditType.uppercase(), (req["installments"] as? Number)?.toInt() ?: 0))
    } else {
      null
    }

    return SdkReflect.construct(
      dataCls,
      listOf(
        (req["idTransactionPartinner"] as? Number)?.toInt(), // IdTransactionPartinner
        req["product"] as? String,                            // PRODUCT (null em cancelamento/estorno/reimpressão)
        req["amount"] as? String,                             // "10,00"
        creditInfo,                                           // creditType
        typeTransaction,                                      // TypeTransaction
        req["pixId"] as? String,
        req["pixReprinter"] == true,
        packageName,                                          // obrigatório
        (req["receipt"] as? Boolean) ?: true,                 // true = o app Sipag imprime o comprovante
      ),
    )
  }

  @ReactMethod
  fun getLastTransaction(promise: Promise) {
    try {
      val infoCls = infoClass() ?: return promise.resolve(null)
      val m = SdkReflect.findMethod(infoCls, "readLastOperationResultJson", 1)
        ?: return promise.reject("SDK_SIGNATURE", "readLastOperationResultJson(context) não encontrado\n${SdkReflect.describe(infoCls)}")
      // Devolve um JsonObject do Gson (ou null quando não há transação concluída).
      val result = m.invoke(sharedInfo(infoCls), ctx)
      promise.resolve(result?.let { SdkReflect.toJsonString(it) })
    } catch (t: Throwable) {
      val cause = (t as? java.lang.reflect.InvocationTargetException)?.targetException ?: t
      promise.reject("SDK_ERROR", "readLastOperationResultJson falhou: ${cause.message}", cause)
    }
  }

  @ReactMethod
  fun getLibVersion(promise: Promise) {
    try {
      val infoCls = infoClass() ?: return promise.resolve(null)
      val m = SdkReflect.findMethod(infoCls, "getLibVersion", 0) ?: return promise.resolve(null)
      promise.resolve(m.invoke(sharedInfo(infoCls))?.toString())
    } catch (t: Throwable) {
      promise.resolve(null)
    }
  }

  companion object {
    private const val TAG = "SipagApiX990"
    private const val PKG = "printx990.br.apix990.internal"
    const val FQN_INFO = "$PKG.TransactionInfo"
    const val FQN_DATA = "$PKG.domain.dto.TransactionData"
    const val FQN_CREDIT_INFO = "$PKG.domain.dto.CreditInfo"

    @Volatile
    private var info: Any? = null

    /** Instância única de TransactionInfo (construtor sem argumentos). */
    @Synchronized
    private fun sharedInfo(infoCls: Class<*>): Any {
      info?.let { return it }
      return SdkReflect.instantiate(infoCls).also { info = it }
    }

    /** MainActivity.onResume → retoma a transação que a lib deixou pendente ao pedir "Gerenciar todos os arquivos". */
    @JvmStatic
    fun onHostResume(activity: Activity) {
      val target = info ?: return
      try {
        SdkReflect.findMethod(target.javaClass, "onHostActivityResume", 1)?.invoke(target, activity)
      } catch (t: Throwable) {
        Log.w(TAG, "onHostActivityResume", t)
      }
    }

    /** MainActivity.onRequestPermissionsResult → a lib continua (ou devolve PERMISSION_DENIED pelo callback). */
    @JvmStatic
    fun onHostPermissionsResult(activity: Activity, requestCode: Int, grantResults: IntArray) {
      val target = info ?: return
      try {
        SdkReflect.findMethod(target.javaClass, "onRequestPermissionsResult", 3)?.invoke(target, activity, requestCode, grantResults)
      } catch (t: Throwable) {
        Log.w(TAG, "onRequestPermissionsResult", t)
      }
    }
  }
}
