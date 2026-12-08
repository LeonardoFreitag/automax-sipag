package br.com.housetech.automax.sipag.bridge

import android.content.Context
import dalvik.system.DexFile
import org.json.JSONArray
import org.json.JSONObject
import java.lang.reflect.Constructor
import java.lang.reflect.Field
import java.lang.reflect.Method
import java.lang.reflect.Modifier
import java.lang.reflect.Proxy

/**
 * Acesso por reflexão às bibliotecas da Sipag (.aar em android/app/libs).
 *
 * Por que reflexão: o app precisa compilar e rodar (provider simulado) mesmo
 * sem os .aar (não versionados). As classes são achadas pelo nome completo
 * conferido no .aar e, como reserva, pelo nome simples dentro do pacote da lib
 * (varredura do dex do próprio APK). `describe()` lista construtores/métodos/
 * campos reais para o "Diagnóstico SDK" da tela de Configuração.
 */
object SdkReflect {
  private var classNames: List<String>? = null
  private val classCache = HashMap<String, Class<*>?>()

  /** Nomes de classes do APK que contêm algum dos [hints] (ex.: "apix990", "pos7"). */
  @Synchronized
  fun sdkClassNames(ctx: Context, hints: List<String>): List<String> {
    val all = classNames ?: run {
      val out = ArrayList<String>()
      val info = ctx.applicationInfo
      val paths = listOfNotNull(info.sourceDir) + (info.splitSourceDirs?.toList() ?: emptyList())
      for (path in paths) {
        try {
          @Suppress("DEPRECATION")
          val dex = DexFile(path)
          val entries = dex.entries()
          while (entries.hasMoreElements()) {
            val name = entries.nextElement()
            val lower = name.lowercase()
            if (lower.startsWith("br.com.housetech.")) continue
            if (lower.contains("sipag") || lower.contains("x990") || lower.contains("pos7") || lower.contains("sicoob")) {
              out.add(name)
            }
          }
          @Suppress("DEPRECATION")
          dex.close()
        } catch (_: Throwable) {
        }
      }
      classNames = out
      out
    }
    return all.filter { n -> hints.any { n.lowercase().contains(it.lowercase()) } }
  }

  /** Acha uma classe pelo nome simples (ou lista de candidatos FQN) dentro do pacote da lib. */
  @Synchronized
  fun findClass(ctx: Context, simpleName: String, hints: List<String>, candidates: List<String> = emptyList()): Class<*>? {
    val key = "$simpleName|${hints.joinToString()}"
    if (classCache.containsKey(key)) return classCache[key]
    val loader = ctx.classLoader
    var found: Class<*>? = null
    for (fqn in candidates) {
      found = try { Class.forName(fqn, false, loader) } catch (_: Throwable) { null }
      if (found != null) break
    }
    if (found == null) {
      val names = sdkClassNames(ctx, hints).filter { it == simpleName || it.endsWith(".$simpleName") || it.endsWith("$$simpleName") }
      for (n in names.sortedBy { it.length }) {
        found = try { Class.forName(n, false, loader) } catch (_: Throwable) { null }
        if (found != null) break
      }
    }
    classCache[key] = found
    return found
  }

  /** Classe da lib que declara um método com este nome (ex.: "processTransaction"). */
  fun findClassWithMethod(ctx: Context, methodName: String, hints: List<String>, paramCount: Int? = null): Class<*>? {
    for (n in sdkClassNames(ctx, hints)) {
      val cls = try { Class.forName(n, false, ctx.classLoader) } catch (_: Throwable) { null } ?: continue
      val has = try {
        cls.methods.any { it.name.equals(methodName, true) && (paramCount == null || it.parameterTypes.size == paramCount) }
      } catch (_: Throwable) { false }
      if (has) return cls
    }
    return null
  }

  fun findMethod(cls: Class<*>, name: String, paramCount: Int? = null): Method? =
    (cls.methods + cls.declaredMethods).firstOrNull {
      it.name.equals(name, true) && (paramCount == null || it.parameterTypes.size == paramCount)
    }?.apply { isAccessible = true }

  // ---------- criação e preenchimento de objetos ----------

  /** Instancia [cls]: construtor sem argumentos, ou (Context)/(Activity), ou alocação sem construtor. */
  fun instantiate(cls: Class<*>, vararg ctorArgs: Any): Any {
    val ctors = cls.declaredConstructors
    ctors.firstOrNull { it.parameterTypes.isEmpty() }?.let { it.isAccessible = true; return it.newInstance() }
    for (arg in ctorArgs) {
      ctors.firstOrNull { it.parameterTypes.size == 1 && it.parameterTypes[0].isAssignableFrom(arg.javaClass) }?.let {
        it.isAccessible = true
        return it.newInstance(arg)
      }
    }
    // Kotlin data class só com construtor completo: aloca sem construtor e preenche campos.
    return allocateWithoutConstructor(cls)
  }

  private fun allocateWithoutConstructor(cls: Class<*>): Any {
    val unsafeClass = Class.forName("sun.misc.Unsafe")
    val f = unsafeClass.getDeclaredField("theUnsafe")
    f.isAccessible = true
    val unsafe = f.get(null)
    return unsafeClass.getMethod("allocateInstance", Class::class.java).invoke(unsafe, cls)!!
  }

  /** Construtor cujos tipos casam com os valores (ex.: CreditInfo(CREDITTYPE, Int)). */
  fun construct(cls: Class<*>, values: List<Any?>): Any {
    val ctor: Constructor<*> = cls.declaredConstructors.firstOrNull { c ->
      c.parameterTypes.size == values.size && c.parameterTypes.indices.all { i -> canCoerce(values[i], c.parameterTypes[i]) }
    } ?: throw IllegalStateException("Construtor de ${cls.name} para ${values.size} argumentos não encontrado: ${signatures(cls.declaredConstructors.toList())}")
    ctor.isAccessible = true
    val args = ctor.parameterTypes.indices.map { i -> coerce(values[i], ctor.parameterTypes[i]) }.toTypedArray()
    return ctor.newInstance(*args)
  }

  /** Atribui [name] = [value] por setter `setName` ou pelo campo `name`. Devolve o tipo usado ou null. */
  fun setProp(target: Any, name: String, value: Any?): Boolean {
    val setterName = "set" + name.replaceFirstChar { it.uppercase() }
    val setter = (target.javaClass.methods + target.javaClass.declaredMethods).firstOrNull {
      it.name.equals(setterName, true) && it.parameterTypes.size == 1 && canCoerce(value, it.parameterTypes[0])
    }
    if (setter != null) {
      setter.isAccessible = true
      setter.invoke(target, coerce(value, setter.parameterTypes[0]))
      return true
    }
    val field = findField(target.javaClass, name) ?: return false
    if (!canCoerce(value, field.type)) return false
    field.isAccessible = true
    field.set(target, coerce(value, field.type))
    return true
  }

  /** Tipo declarado de uma propriedade (setter ou campo) — usado para resolver enums. */
  fun propType(cls: Class<*>, name: String): Class<*>? {
    val setterName = "set" + name.replaceFirstChar { it.uppercase() }
    (cls.methods + cls.declaredMethods).firstOrNull { it.name.equals(setterName, true) && it.parameterTypes.size == 1 }
      ?.let { return it.parameterTypes[0] }
    return findField(cls, name)?.type
  }

  private fun findField(cls: Class<*>, name: String): Field? {
    var c: Class<*>? = cls
    while (c != null && c != Any::class.java) {
      c.declaredFields.firstOrNull { it.name.equals(name, true) }?.let { return it }
      c = c.superclass
    }
    return null
  }

  private fun boxed(t: Class<*>): Class<*> = when (t) {
    java.lang.Integer.TYPE -> java.lang.Integer::class.java
    java.lang.Long.TYPE -> java.lang.Long::class.java
    java.lang.Boolean.TYPE -> java.lang.Boolean::class.java
    java.lang.Double.TYPE -> java.lang.Double::class.java
    java.lang.Float.TYPE -> java.lang.Float::class.java
    java.lang.Short.TYPE -> java.lang.Short::class.java
    else -> t
  }

  fun canCoerce(value: Any?, type: Class<*>): Boolean {
    if (value == null) return !type.isPrimitive
    val t = boxed(type)
    if (t.isInstance(value)) return true
    return when {
      t == java.lang.Integer::class.java || t == java.lang.Long::class.java || t == java.lang.Short::class.java ->
        value is Number || (value is String && value.toLongOrNull() != null)
      t == java.lang.Double::class.java || t == java.lang.Float::class.java ->
        value is Number || (value is String && value.toDoubleOrNull() != null)
      t == java.lang.Boolean::class.java -> value is Boolean || value is String
      t == String::class.java || t == CharSequence::class.java -> value is String || value is Number || value is Boolean
      t.isEnum -> value is String && t.enumConstants.any { (it as Enum<*>).name.equals(value, true) }
      else -> false
    }
  }

  fun coerce(value: Any?, type: Class<*>): Any? {
    if (value == null) return null
    val t = boxed(type)
    if (t.isInstance(value)) return value
    return when {
      t == java.lang.Integer::class.java -> (value as? Number)?.toInt() ?: value.toString().toLong().toInt()
      t == java.lang.Long::class.java -> (value as? Number)?.toLong() ?: value.toString().toLong()
      t == java.lang.Short::class.java -> (value as? Number)?.toShort() ?: value.toString().toShort()
      t == java.lang.Double::class.java -> (value as? Number)?.toDouble() ?: value.toString().toDouble()
      t == java.lang.Float::class.java -> (value as? Number)?.toFloat() ?: value.toString().toFloat()
      t == java.lang.Boolean::class.java -> value as? Boolean ?: value.toString().equals("true", true)
      t == String::class.java || t == CharSequence::class.java ->
        if (value is Double && value % 1.0 == 0.0) value.toLong().toString() else value.toString()
      t.isEnum -> t.enumConstants.first { (it as Enum<*>).name.equals(value.toString(), true) }
      else -> value
    }
  }

  // ---------- callbacks ----------

  /**
   * Implementa uma interface de callback da lib (ou uma lambda Kotlin, FunctionN)
   * entregando cada chamada a [onCall] com o nome do método e os argumentos.
   */
  fun callbackProxy(iface: Class<*>, onCall: (method: String, args: Array<out Any?>) -> Unit): Any {
    require(iface.isInterface) { "Callback ${iface.name} não é interface: ${describe(iface)}" }
    return Proxy.newProxyInstance(iface.classLoader, arrayOf(iface)) { proxy, method, args ->
      when (method.name) {
        "equals" -> proxy === args?.getOrNull(0)
        "hashCode" -> System.identityHashCode(proxy)
        "toString" -> "SipagCallbackProxy(${iface.name})"
        else -> {
          try { onCall(method.name, args ?: emptyArray()) } catch (_: Throwable) {}
          defaultReturn(method.returnType)
        }
      }
    }
  }

  private fun defaultReturn(t: Class<*>): Any? = when (t) {
    java.lang.Boolean.TYPE -> false
    java.lang.Integer.TYPE -> 0
    java.lang.Long.TYPE -> 0L
    java.lang.Double.TYPE -> 0.0
    java.lang.Float.TYPE -> 0f
    java.lang.Short.TYPE -> 0.toShort()
    java.lang.Void.TYPE -> null
    else -> if (t.name == "kotlin.Unit") try { t.getField("INSTANCE").get(null) } catch (_: Throwable) { null } else null
  }

  // ---------- serialização ----------

  /** Serializa o retorno da lib: String JSON passa direto; objeto vira JSON pelos getters/campos. */
  fun toJsonString(value: Any?): String = when (value) {
    null -> "{}"
    is String -> value
    else -> if (isJsonTree(value)) value.toString() else toJson(value, 0).toString()
  }

  /** JsonObject/JsonElement do Gson (X990: readLastOperationResultJson) ou org.json: toString() já é o JSON. */
  private fun isJsonTree(value: Any): Boolean {
    val name = value.javaClass.name
    return name.startsWith("com.google.gson.") || name.startsWith("org.json.")
  }

  fun toJson(value: Any?, depth: Int): Any? {
    if (value == null) return JSONObject.NULL
    if (value is String || value is Number || value is Boolean) return value
    if (value is CharSequence) return value.toString()
    if (value is Enum<*>) return value.name
    if (depth > 3) return value.toString()
    if (value is Map<*, *>) {
      val o = JSONObject()
      value.forEach { (k, v) -> o.put(k.toString(), toJson(v, depth + 1)) }
      return o
    }
    if (value is Iterable<*>) return JSONArray().apply { value.forEach { put(toJson(it, depth + 1)) } }
    if (value.javaClass.isArray) {
      val arr = JSONArray()
      val len = java.lang.reflect.Array.getLength(value)
      for (i in 0 until len) arr.put(toJson(java.lang.reflect.Array.get(value, i), depth + 1))
      return arr
    }
    val o = JSONObject()
    for (m in value.javaClass.methods) {
      if (m.parameterTypes.isNotEmpty() || Modifier.isStatic(m.modifiers) || m.name == "getClass") continue
      val prop = when {
        m.name.startsWith("get") && m.name.length > 3 -> m.name.substring(3).replaceFirstChar { it.lowercase() }
        m.name.startsWith("is") && m.name.length > 2 && (m.returnType == java.lang.Boolean.TYPE) ->
          m.name.substring(2).replaceFirstChar { it.lowercase() }
        else -> continue
      }
      try { o.put(prop, toJson(m.invoke(value), depth + 1)) } catch (_: Throwable) {}
    }
    var c: Class<*>? = value.javaClass
    while (c != null && c != Any::class.java) {
      for (f in c.declaredFields) {
        if (Modifier.isStatic(f.modifiers) || o.has(f.name) || f.name.startsWith("$")) continue
        try { f.isAccessible = true; o.put(f.name, toJson(f.get(value), depth + 1)) } catch (_: Throwable) {}
      }
      c = c.superclass
    }
    return o
  }

  // ---------- diagnóstico ----------

  private fun signatures(items: List<Any>): String = items.joinToString("; ") { it.toString() }

  fun describe(cls: Class<*>): String {
    val sb = StringBuilder()
    sb.append(if (cls.isInterface) "interface " else if (cls.isEnum) "enum " else "class ").append(cls.name).append('\n')
    if (cls.isEnum) sb.append("  valores: ").append(cls.enumConstants.joinToString { (it as Enum<*>).name }).append('\n')
    cls.declaredConstructors.forEach { sb.append("  new(").append(it.parameterTypes.joinToString { p -> p.simpleName }).append(")\n") }
    cls.declaredFields.filter { !Modifier.isStatic(it.modifiers) }.forEach {
      sb.append("  campo ").append(it.name).append(": ").append(it.type.simpleName).append('\n')
    }
    cls.declaredMethods.filter { Modifier.isPublic(it.modifiers) }.forEach {
      sb.append("  ").append(it.name).append('(').append(it.parameterTypes.joinToString { p -> p.simpleName })
        .append("): ").append(it.returnType.simpleName).append('\n')
    }
    return sb.toString()
  }

  fun describeAll(ctx: Context, hints: List<String>, limit: Int = 60): String {
    val names = sdkClassNames(ctx, hints)
    if (names.isEmpty()) return "Nenhuma classe encontrada para ${hints.joinToString()} (o .aar está em android/app/libs?)\n"
    val sb = StringBuilder("${names.size} classes (${hints.joinToString()}):\n")
    for (n in names.filter { !it.contains("$") }.take(limit)) {
      try { sb.append(describe(Class.forName(n, false, ctx.classLoader))) } catch (t: Throwable) { sb.append("$n: ${t.javaClass.simpleName}\n") }
    }
    return sb.toString()
  }
}
