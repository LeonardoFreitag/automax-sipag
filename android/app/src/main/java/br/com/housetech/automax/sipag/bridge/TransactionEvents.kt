package br.com.housetech.automax.sipag.bridge

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule

/** Evento único para os dois SDKs: { requestId, raw?, error?, method? } (ver src/providers/nativeBridge.ts). */
object TransactionEvents {
  const val NAME = "SipagTransactionResult"

  fun emit(ctx: ReactApplicationContext, requestId: String, raw: String?, error: String?, method: String? = null) {
    val map = Arguments.createMap().apply {
      putString("requestId", requestId)
      if (raw != null) putString("raw", raw)
      if (error != null) putString("error", error)
      if (method != null) putString("method", method)
    }
    ctx.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit(NAME, map)
  }

  /** Converte os argumentos de um callback da lib em JSON cru. */
  fun argsToRaw(args: Array<out Any?>): String {
    if (args.size == 1) return SdkReflect.toJsonString(args[0])
    val strings = args.filterIsInstance<String>()
    strings.firstOrNull { it.trim().startsWith("{") }?.let { return it }
    val arr = org.json.JSONArray()
    args.forEach { arr.put(SdkReflect.toJson(it, 0)) }
    return org.json.JSONObject().put("args", arr).toString()
  }
}
