package com.kolnoa.app.data

import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.net.URLEncoder

/** An installed Stremio addon: its manifest decides which resources (catalog/meta/stream/subtitles) it answers. */
data class Addon(val transportUrl: String, val manifest: J, val flags: J? = null) {
    val name get() = manifest.str("name") ?: transportUrl
    val id get() = manifest.str("id") ?: transportUrl
    val base get() = transportUrl.removeSuffix("/manifest.json")
    val builtin get() = flags?.bool("builtin") == true
    val catalogs get() = manifest.objs("catalogs")
    fun toJson(): J = jsonOf("transportUrl" to transportUrl, "manifest" to manifest, "flags" to (flags ?: JsonObject(emptyMap())))

    private fun resource(name: String): J? = manifest.arr("resources").firstNotNullOfOrNull {
        when (it) {
            is JsonPrimitive -> if (it.content == name) jsonOf("name" to name) else null
            is JsonObject -> if (it.str("name") == name) it else null
            else -> null
        }
    }

    fun supports(res: String, type: String, id: String? = null): Boolean {
        val r = resource(res) ?: return false
        val types = r.strs("types").ifEmpty { manifest.strs("types") }
        val prefixes = if (r.containsKey("idPrefixes")) r.strs("idPrefixes") else if (manifest.containsKey("idPrefixes")) manifest.strs("idPrefixes") else null
        return type in types && (id == null || prefixes == null || prefixes.any { id.startsWith(it) })
    }

    companion object {
        fun from(o: J) = Addon(o.str("transportUrl") ?: "", o.obj("manifest") ?: JsonObject(emptyMap()), o.obj("flags"))
    }
}

/** A catalog's extras ("genre", "search", "skip"…) with which of them are required. */
fun extrasOf(catalog: J): List<J> {
    val list = catalog.objs("extra").toMutableList()
    for (n in catalog.strs("extraSupported")) if (list.none { it.str("name") == n }) list += jsonOf("name" to n)
    for (n in catalog.strs("extraRequired")) {
        val i = list.indexOfFirst { it.str("name") == n }
        if (i >= 0) list[i] = list[i].with("isRequired" to true) else list += jsonOf("name" to n, "isRequired" to true)
    }
    return list
}
fun requiredExtras(catalog: J) = extrasOf(catalog).filter { it.bool("isRequired") }.mapNotNull { it.str("name") }

object Addons {
    private val cache = HashMap<String, Pair<Long, J>>()
    private val lock = Mutex()
    private const val TTL = 10 * 60_000L

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")

    suspend fun fetch(addon: Addon, resource: String, type: String, id: String, extra: Map<String, String> = emptyMap()): J {
        val ex = extra.filterValues { it.isNotEmpty() }.entries.joinToString("&") { (k, v) -> "${enc(k)}=${enc(v)}" }
        val url = "${addon.base}/$resource/${enc(type)}/${enc(id).replace("%3A", ":")}${if (ex.isEmpty()) "" else "/$ex"}.json"
        lock.withLock { cache[url]?.let { (at, v) -> if (System.currentTimeMillis() - at < TTL) return v } }
        val v = Http.getObj(url)
        lock.withLock { cache[url] = System.currentTimeMillis() to v }
        return v
    }

    suspend fun manifest(url: String): J {
        val m = Http.getObj(normalize(url))
        require(m.str("id") != null && m.containsKey("resources")) { "Not a valid addon manifest" }
        return m
    }

    fun normalize(url: String) = url.trim().replace(Regex("^stremio://", RegexOption.IGNORE_CASE), "https://")

    /** First addon (in install order = priority) that can describe the item wins, like Stremio. */
    suspend fun meta(addons: List<Addon>, type: String, id: String): J {
        var err: Exception = Exception("No addon provides details for this item")
        for (a in addons.filter { it.supports("meta", type, id) }) {
            try { fetch(a, "meta", type, id).obj("meta")?.let { return it } } catch (e: Exception) { err = e }
        }
        throw err
    }

    /** Asks every capable addon at once; results arrive through [onResult] as each one answers. */
    suspend fun all(addons: List<Addon>, resource: String, type: String, id: String, extra: Map<String, String> = emptyMap(), onResult: suspend (Addon, J?) -> Unit) = coroutineScope {
        addons.filter { it.supports(resource, type, id) }.map { a ->
            async { onResult(a, runCatching { fetch(a, resource, type, id, extra) }.getOrNull()) }
        }.awaitAll()
    }
}
