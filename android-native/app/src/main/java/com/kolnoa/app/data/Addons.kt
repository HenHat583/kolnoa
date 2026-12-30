package com.kolnoa.app.data

import kotlinx.coroutines.Deferred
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
        // "idPrefixes": null (Wizdom, the translate addon) means any id, like missing: it was read as "no id", so those
        // addons were never asked on phone and TV (1.4.6).
        fun pre(o: J) = (o["idPrefixes"] as? kotlinx.serialization.json.JsonArray)?.let { o.strs("idPrefixes") }
        val prefixes = pre(r) ?: pre(manifest)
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

    // Subtitle addons often sit on small free API quotas (Wyzie: 1,000 a day). One answer per addon and title, kept for
    // hours: the next source, a retry or a seek never asks again; a failure isn't asked again for 10 minutes. An addon that
    // says its limit is reached is left alone until the next 00:00 UTC (when such quotas reset).
    private const val SUB_TTL = 6 * 3600_000L
    private val pending = HashMap<String, Deferred<J>>()
    private val failed = HashMap<String, Long>()
    fun nextUtcMidnight(t: Long = System.currentTimeMillis()) = (t / 86_400_000L + 1) * 86_400_000L
    private val limitMessage = Regex("rate.?limit|limit (reached|exceeded)|quota (exceeded|exhausted|reached)|too many requests", RegexOption.IGNORE_CASE)
    // Kill switch for automated tests: `adb shell setprop debug.kolnoa.nosubs 1` (then restart the app). Only subtitle
    // addons on the PC or the LAN (the fake one) are asked; the engine gets KOLNOA_NO_REAL_SUBS too (Engine.kt).
    val noRealSubs: Boolean by lazy {
        runCatching { Class.forName("android.os.SystemProperties").getMethod("get", String::class.java).invoke(null, "debug.kolnoa.nosubs") == "1" }.getOrDefault(false)
    }
    private val localHost = Regex("^(localhost|127\\.|10\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.)")
    fun isLocal(url: String) = runCatching { localHost.containsMatchIn(java.net.URI(url).host ?: "") }.getOrDefault(false)
    fun isLimitReply(status: Int, text: String) = status == 429 || limitMessage.containsMatchIn(text)

    suspend fun fetch(addon: Addon, resource: String, type: String, id: String, extra: Map<String, String> = emptyMap()): J {
        val ex = extra.filterValues { it.isNotEmpty() }.entries.joinToString("&") { (k, v) -> "${enc(k)}=${enc(v)}" }
        val path = "${addon.base}/$resource/${enc(type)}/${enc(id).replace("%3A", ":")}"
        val url = "$path${if (ex.isEmpty()) "" else "/$ex"}.json"
        val subs = resource == "subtitles"
        val key = if (subs) path else url // subtitles: per title, whatever file (hash / filename) asked first
        val now = System.currentTimeMillis()
        val request = lock.withLock {
            cache[key]?.let { (at, v) -> if (now - at < (if (subs) SUB_TTL else TTL)) return v }
            if (!subs) return@withLock null
            Store.keptSubtitleList(key)?.let { cache[key] = now to it; return it }
            if (Store.subtitleListFailed(key)) throw java.io.IOException("Subtitle addon failed recently, asked again later")
            if (noRealSubs && !isLocal(url)) {
                android.util.Log.i("KolnoaPlayer", "subtitle request blocked ${addon.manifest.str("name") ?: "unknown"}")
                throw java.io.IOException("Real subtitle addons are off (debug.kolnoa.nosubs)")
            }
            if (Store.subtitlePause(addon.base) > now) throw java.io.IOException("Daily limit reached, paused until 00:00 UTC")
            if (now - (failed[key] ?: 0) < TTL) throw java.io.IOException("Recent subtitle request failed")
            // Switching source cancels the caller, not the shared network request.
            pending.getOrPut(key) {
                Store.scope.async {
                    try {
                        android.util.Log.i("KolnoaPlayer", "subtitle request list ${addon.manifest.str("name") ?: "unknown"}")
                        val v = Http.request("GET", url, subtitleAddon = true) as J
                        lock.withLock { cache[key] = System.currentTimeMillis() to v }
                        Store.keepSubtitleList(key, v)
                        v
                    } catch (e: Exception) {
                        if (e is HttpError && e.status == 429) Store.pauseSubtitles(addon.base, nextUtcMidnight())
                        else { lock.withLock { failed[key] = System.currentTimeMillis() }; Store.keepSubtitleFailure(key) }
                        throw e
                    } finally {
                        lock.withLock { pending.remove(key) }
                    }
                }
            }
        }
        if (request != null) return request.await()
        val v = Http.getObj(url)
        lock.withLock { cache[key] = System.currentTimeMillis() to v }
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

    // Addons that spend Hen's Wyzie key (1,000 a day): SubSense, or a manifest / URL (also a base64 config segment) that
    // points at wyzie. Asked only when no other subtitle addon has Hebrew made by people for the title.
    private val wyzie = Regex("wyzie", RegexOption.IGNORE_CASE)
    fun isLastResort(a: Addon): Boolean {
        val path = runCatching { java.net.URLDecoder.decode(a.transportUrl, "UTF-8") }.getOrDefault(a.transportUrl)
        if (Regex("subsense", RegexOption.IGNORE_CASE).containsMatchIn("${a.manifest.str("id")} ${a.name}") || wyzie.containsMatchIn(path + a.manifest)) return true
        return path.split('/', '?', '=', '&').any { seg ->
            seg.length > 12 && runCatching { wyzie.containsMatchIn(String(android.util.Base64.decode(seg, android.util.Base64.URL_SAFE or android.util.Base64.NO_WRAP))) }.getOrDefault(false)
        }
    }
    private val hebrew = Regex("^(he|heb|iw)$", RegexOption.IGNORE_CASE)
    fun hasHumanHebrew(a: Addon, res: J?) = !Regex("translat", RegexOption.IGNORE_CASE).containsMatchIn(a.name) &&
        res?.objs("subtitles")?.any { hebrew.matches(it.str("lang") ?: "") && it.str("url") != null } == true

    /** Asks every capable addon at once; results arrive through [onResult] as each one answers. Subtitles: the
     *  last-resort addons ([isLastResort]) only after the others, and only when none of them had Hebrew. */
    suspend fun all(addons: List<Addon>, resource: String, type: String, id: String, extra: Map<String, String> = emptyMap(), onResult: suspend (Addon, J?) -> Unit) = coroutineScope {
        val list = addons.filter { it.supports(resource, type, id) }
        val (late, first) = if (resource == "subtitles") list.partition(::isLastResort) else emptyList<Addon>() to list
        fun ask(group: List<Addon>) = group.map { a ->
            async { runCatching { fetch(a, resource, type, id, extra) }.getOrNull().also { onResult(a, it) } }
        }
        // (a translate addon never has Hebrew made by people: the last resort doesn't wait for it, often on a home PC that
        // a phone on 4G can't reach)
        val asked = ask(first)
        val decisive = first.indices.filter { !Regex("translat", RegexOption.IGNORE_CASE).containsMatchIn(first[it].name) }
        val got = decisive.associateWith { asked[it].await() }
        if (late.isNotEmpty() && decisive.none { hasHumanHebrew(first[it], got[it]) }) ask(late).awaitAll()
        asked.awaitAll()
    }
}
