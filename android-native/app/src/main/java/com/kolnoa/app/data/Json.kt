package com.kolnoa.app.data

import android.util.Base64
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.longOrNull

// Stremio metas, streams and the engine's state are loosely shaped JSON: read them through these accessors
// instead of rigid classes, so unknown or missing fields never break a screen.
typealias J = JsonObject

val json = Json { ignoreUnknownKeys = true; isLenient = true; explicitNulls = false }

fun J.str(k: String): String? = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull
fun J.num(k: String): Double? = (this[k] as? JsonPrimitive)?.doubleOrNull ?: str(k)?.toDoubleOrNull()
fun J.long(k: String): Long? = (this[k] as? JsonPrimitive)?.longOrNull ?: num(k)?.toLong()
fun J.int(k: String): Int? = num(k)?.toInt()
fun J.bool(k: String): Boolean = (this[k] as? JsonPrimitive)?.booleanOrNull ?: false
fun J.obj(k: String): J? = this[k] as? JsonObject
fun J.arr(k: String): JsonArray = this[k] as? JsonArray ?: JsonArray(emptyList())
fun J.objs(k: String): List<J> = arr(k).mapNotNull { it as? JsonObject }
fun J.strs(k: String): List<String> = arr(k).mapNotNull { (it as? JsonPrimitive)?.contentOrNull }

fun J.with(vararg pairs: Pair<String, Any?>): J = JsonObject(toMutableMap().apply { for ((k, v) in pairs) put(k, v.toJson()) })
fun jsonOf(vararg pairs: Pair<String, Any?>): J = JsonObject(pairs.associate { (k, v) -> k to v.toJson() })

@Suppress("UNCHECKED_CAST")
fun Any?.toJson(): JsonElement = when (this) {
    null -> JsonNull
    is JsonElement -> this
    is String -> JsonPrimitive(this)
    is Number -> JsonPrimitive(this)
    is Boolean -> JsonPrimitive(this)
    is Map<*, *> -> JsonObject((this as Map<String, Any?>).mapValues { it.value.toJson() })
    is Iterable<*> -> JsonArray(map { it.toJson() })
    is Array<*> -> JsonArray(map { it.toJson() })
    else -> JsonPrimitive(toString())
}

fun b64(o: JsonElement): String = Base64.encodeToString(o.toString().toByteArray(), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
fun unb64(s: String): J? = runCatching { json.parseToJsonElement(String(Base64.decode(s, Base64.URL_SAFE))) as J }.getOrNull()

fun fmtTime(sec: Double): String {
    val s = if (sec.isFinite() && sec > 0) sec.toLong() else 0
    val h = s / 3600; val m = (s % 3600) / 60; val r = s % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, r) else "%d:%02d".format(m, r)
}
