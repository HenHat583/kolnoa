package com.kolnoa.app.data

import android.content.Context
import android.content.SharedPreferences
import com.kolnoa.app.engine.Engine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import java.net.URLEncoder
import java.time.Instant

/** Everything the screens show that lives in the engine: account, addons, profiles and the active profile's data. */
data class AppState(
    val loaded: Boolean = false,
    val profiles: List<J> = emptyList(),
    val profileId: String? = null,
    val account: J? = null,
    val serverAddons: List<Addon> = emptyList(),
    val builtin: List<Addon> = emptyList(),
    val library: Map<String, J> = emptyMap(),
    val settings: J = JsonObject(emptyMap()),
    val tv: J = JsonObject(emptyMap()),
    val sources: List<J> = emptyList(),
    val server: J = JsonObject(emptyMap()),
) {
    val profile get() = profiles.firstOrNull { it.str("id") == profileId }
    /** Addons visible to the active profile: account addons + the built-in IPTV addon, minus disabled / adult (kids). */
    val addons: List<Addon> get() {
        val off = settings.strs("disabledAddons").toSet()
        val kids = profile?.bool("kids") == true
        return (serverAddons + builtin).filter { it.transportUrl !in off && !(kids && it.manifest.obj("behaviorHints")?.bool("adult") == true) }
    }
    val continueWatching get() = library.values
        .filter { (it.obj("state")?.num("timeOffset") ?: 0.0) > 0 || it.obj("state")?.bool("upNext") == true }
        .sortedByDescending { it.obj("state")?.str("lastWatched") ?: "" }
}

object Store {
    private val _s = MutableStateFlow(AppState())
    val state: StateFlow<AppState> = _s.asStateFlow()
    val s get() = _s.value
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var prefs: SharedPreferences
    private val E = Engine.BASE

    fun init(ctx: Context) { prefs = ctx.getSharedPreferences("kolnoa", Context.MODE_PRIVATE); subLists = ctx.getSharedPreferences("kolnoa-sub-lists", Context.MODE_PRIVATE) }

    // Keep the pause across restarts without persisting configured addon URLs.
    fun subtitlePause(base: String) = prefs.getLong("subLimit-" + base.hashCode(), 0L)
    fun pauseSubtitles(base: String, until: Long) = prefs.edit().putLong("subLimit-" + base.hashCode(), until).apply()

    // Subtitle addon answers on disk: the last 50, for 24 h, so an app restart never asks the free quotas again.
    private lateinit var subLists: SharedPreferences
    fun keptSubtitleList(key: String): J? = subLists.getString(key, null)?.let { v ->
        val at = v.substringBefore(' ').toLongOrNull() ?: 0L
        if (System.currentTimeMillis() - at > 86_400_000L) null else runCatching { json.parseToJsonElement(v.substringAfter(' ')) as J }.getOrNull()
    }
    // A failure (host down, HTTP error) is kept for 2 h: a dead addon isn't asked again on every restart (1.4.2 re-asked
    // "כתוביות בעברית", whose host no longer resolves, after each restart: only answers were kept).
    fun subtitleListFailed(key: String) = subLists.getString(key, null)?.let { v ->
        v.endsWith(" failed") && System.currentTimeMillis() - (v.substringBefore(' ').toLongOrNull() ?: 0L) < 2 * 3600_000L
    } ?: false
    fun keepSubtitleFailure(key: String) = subLists.edit().putString(key, "${System.currentTimeMillis()} failed").apply()
    fun keepSubtitleList(key: String, v: J) {
        val old = subLists.all.entries.sortedByDescending { (it.value as? String)?.substringBefore(' ')?.toLongOrNull() ?: 0L }.drop(49)
        subLists.edit().apply { old.forEach { remove(it.key) } }.putString(key, "${System.currentTimeMillis()} $v").apply()
    }

    private fun applyPublic(p: J) = _s.update {
        it.copy(
            account = p.obj("account"),
            serverAddons = p.objs("addons").map(Addon::from),
            profiles = p.objs("profiles"),
            sources = p.objs("iptvSources"),
            server = p.obj("server")?.let { srv -> JsonObject(it.server + srv) } ?: it.server,
        )
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
    private fun P(path: String) = "$E/api/p/${s.profileId}/$path"

    /** Waits for the on-device engine (it starts with the process), then loads state. */
    suspend fun load() {
        var pid = prefs.getString("profile", null)
        var st: J? = null
        for (i in 0 until 200) {
            st = runCatching { Http.getObj("$E/api/state${if (pid != null) "?profile=$pid" else ""}") }.getOrNull()
            if (st != null) break
            delay(300)
        }
        st ?: throw IllegalStateException("The Kolnoa engine did not start")
        val profiles = st.objs("profiles")
        val p = profiles.firstOrNull { it.str("id") == pid }
        if (p == null || p.bool("hasPin") && prefs.getString("unlocked", null) != pid) pid = null
        applyPublic(st)
        val data = if (pid != null) st.obj("profileData") else null
        _s.update {
            it.copy(
                loaded = true, server = st.obj("server") ?: it.server, profileId = pid,
                library = data?.obj("library")?.mapValues { e -> e.value as J } ?: emptyMap(),
                settings = data?.obj("settings") ?: JsonObject(emptyMap()), tv = data?.obj("tv") ?: JsonObject(emptyMap()),
            )
        }
        loadBuiltin()
    }

    private suspend fun loadBuiltin() {
        val m = runCatching { Http.getObj("$E/iptv/manifest.json") }.getOrNull()
        _s.update { it.copy(builtin = if (m != null && m.objs("catalogs").isNotEmpty()) listOf(Addon("$E/iptv/manifest.json", m, jsonOf("builtin" to true))) else emptyList()) }
    }

    // ---- profiles
    suspend fun selectProfile(id: String, pin: String? = null) {
        val p = s.profiles.first { it.str("id") == id }
        if (p.bool("hasPin")) {
            val ok = (Http.request("POST", "$E/api/profiles/$id/unlock", jsonOf("pin" to pin)) as J).bool("ok")
            if (!ok) throw IllegalArgumentException("Wrong PIN")
            prefs.edit().putString("unlocked", id).apply()
        }
        prefs.edit().putString("profile", id).apply()
        load()
    }
    fun leaveProfile() { prefs.edit().remove("profile").remove("unlocked").apply(); _s.update { it.copy(profileId = null) } }
    /** pin: null leaves it as it is, "" removes it. */
    suspend fun saveProfile(id: String?, name: String, avatar: String, color: String, kids: Boolean, pin: String?) {
        val body = jsonOf("name" to name, "avatar" to avatar, "color" to color, "kids" to kids, *(if (pin != null) arrayOf("pin" to pin) else emptyArray()))
        applyPublic(Http.request(if (id == null) "POST" else "PUT", if (id == null) "$E/api/profiles" else "$E/api/profiles/$id", body) as J)
    }
    suspend fun deleteProfile(id: String) {
        applyPublic(Http.request("DELETE", "$E/api/profiles/$id") as J)
        if (id == s.profileId) leaveProfile()
    }

    // ---- account (sign-in happens on stremio.com: link code + approval)
    suspend fun linkCreate() = Http.request("POST", "$E/api/account/link") as J
    suspend fun linkPoll(code: String): Boolean {
        val r = Http.get("$E/api/account/link/$code") as J
        if (r.bool("pending")) return false
        applyPublic(r); return true
    }
    suspend fun logout() = applyPublic(Http.request("POST", "$E/api/account/logout") as J)
    suspend fun sync() = applyPublic(Http.request("POST", "$E/api/account/sync") as J)

    // ---- addons
    private suspend fun saveAddons(list: List<Addon>) {
        _s.update { it.copy(serverAddons = list) }
        applyPublic(Http.request("PUT", "$E/api/addons", JsonArray(list.map { it.toJson() })) as J)
    }
    suspend fun installAddon(url: String) {
        val t = Addons.normalize(url)
        val m = Addons.manifest(t)
        saveAddons(s.serverAddons.filter { it.transportUrl != t } + Addon(t, m, JsonObject(emptyMap())))
    }
    suspend fun uninstallAddon(t: String) = saveAddons(s.serverAddons.filter { it.transportUrl != t })
    suspend fun setAddonEnabled(t: String, on: Boolean) {
        val off = s.settings.strs("disabledAddons").toMutableSet()
        if (on) off -= t else off += t
        saveSettings(mapOf("disabledAddons" to off.toList()))
    }

    // ---- per-profile settings / live TV customisation
    suspend fun saveSettings(patch: Map<String, Any?>) {
        _s.update { it.copy(settings = it.settings.with(*patch.toList().toTypedArray())) }
        Http.request("PUT", P("settings"), patch.toJson())
    }
    fun saveTv(patch: Map<String, Any?>) {
        _s.update { it.copy(tv = it.tv.with(*patch.toList().toTypedArray())) }
        scope.launch { runCatching { Http.request("PUT", P("tv"), patch.toJson()) } }
    }

    // ---- IPTV sources (shared by all profiles)
    suspend fun addSource(src: Map<String, Any?>) { applyPublic(Http.request("POST", "$E/api/iptv/sources", src.toJson()) as J); loadBuiltin() }
    /** Reloads everything, also after an error: the profile's favourites and numbers for its channels are gone too. */
    suspend fun removeSource(id: String) { try { Http.request("DELETE", "$E/api/iptv/sources/$id") } finally { load() } }
    suspend fun refreshSource(id: String) { applyPublic(Http.request("POST", "$E/api/iptv/sources/$id/refresh") as J); loadBuiltin() }

    // ---- library (per profile)
    private fun now() = Instant.now().toString()
    private fun itemFor(meta: J): J {
        val id = meta.str("id")!!
        val cur = s.library[id]
        val base = cur ?: jsonOf(
            "_id" to id, "type" to meta.str("type"), "name" to meta.str("name"), "poster" to meta.str("poster"),
            "posterShape" to (meta.str("posterShape") ?: "poster"), "background" to meta.str("background"), "logo" to meta.str("logo"),
            "removed" to true, "temp" to true, "_ctime" to now(), "_mtime" to now(),
            "state" to jsonOf("lastWatched" to null, "timeOffset" to 0, "duration" to 0, "video_id" to null, "watched" to emptyList<String>(),
                "timesWatched" to 0, "upNext" to false, "lastStream" to null),
        )
        return base.with(
            "name" to (meta.str("name") ?: base.str("name")), "poster" to (meta.str("poster") ?: base.str("poster")),
            "background" to (meta.str("background") ?: base.str("background")), "logo" to (meta.str("logo") ?: base.str("logo")),
        )
    }
    private fun put(item: J) {
        val i = item.with("_mtime" to now())
        val id = i.str("_id")!!
        _s.update { it.copy(library = it.library + (id to i)) }
        scope.launch { runCatching { Http.request("PUT", P("library/${enc(id)}"), i) } }
    }
    private fun J.state() = obj("state") ?: JsonObject(emptyMap())

    fun addToLibrary(meta: J) = put(itemFor(meta).with("removed" to false, "temp" to false))
    fun removeFromLibrary(id: String) { s.library[id]?.let { put(it.with("removed" to true)) } }
    fun saveProgress(meta: J, videoId: String, time: Double, duration: Double, stream: J?) {
        val i = itemFor(meta)
        val st = i.state()
        put(i.with("state" to st.with("lastWatched" to now(), "timeOffset" to time, "duration" to duration, "video_id" to videoId, "upNext" to false,
            "lastStream" to (if (stream != null) jsonOf("videoId" to videoId, "stream" to stream) else st["lastStream"]))))
    }
    fun finishVideo(meta: J, videoId: String, nextVideoId: String?) {
        val i = itemFor(meta)
        val st = i.state()
        val watched = (st.strs("watched") + videoId).distinct()
        put(i.with("state" to st.with("lastWatched" to now(), "watched" to watched, "timesWatched" to ((st.int("timesWatched") ?: 0) + 1),
            "timeOffset" to 0, "video_id" to (nextVideoId ?: videoId), "upNext" to (nextVideoId != null))))
    }
    fun setWatched(meta: J, ids: List<String>, watched: Boolean) {
        val i = itemFor(meta)
        val st = i.state()
        val set = st.strs("watched").toMutableSet().apply { if (watched) addAll(ids) else removeAll(ids.toSet()) }
        put(i.with("state" to st.with("watched" to set.toList())))
    }

    /** The library again from the engine, which first pulls what other devices watched (Stremio account sync). */
    suspend fun refreshLibrary() {
        val pid = s.profileId ?: return
        val d = runCatching { Http.getObj("$E/api/state?profile=$pid") }.getOrNull()?.obj("profileData") ?: return
        if (s.profileId == pid) _s.update { it.copy(library = d.obj("library")?.mapValues { e -> e.value as J } ?: it.library) }
    }

    /** Skip marks [{kind: intro|recap|credits, start, end}] (seconds) for a video: IntroDB, AniSkip, the file's chapters. */
    suspend fun skips(videoId: String, anime: Boolean, durS: Double, url: String?, headers: Map<String, String>) = runCatching {
        val h = if (headers.isEmpty()) "" else "&h=" + enc(JsonObject(headers.mapValues { kotlinx.serialization.json.JsonPrimitive(it.value) }).toString())
        (Http.get("$E/api/skips?id=${enc(videoId)}&anime=${if (anime) 1 else 0}&dur=${durS.toLong()}${url?.let { "&url=" + enc(it) } ?: ""}$h") as JsonArray).map { it as J }
    }.getOrDefault(emptyList())
    /** An addon subtitle file machine-translated into Hebrew by the engine; read like any addon file (subtitleCues). */
    fun translatedUrl(url: String, lang: String, videoId: String = "", title: String = "") =
        "$E/api/subtitles/translate?url=${enc(url)}&lang=${enc(lang)}&id=${enc(videoId)}&title=${enc(title)}"
    /** What of that translation is done so far: {cues, done, error}; from (seconds) = where the viewer is, translated first. */
    suspend fun translatedSoFar(url: String, from: Double) = Http.getObj("$url&partial=1&from=${from.toLong()}")
    /** Hebrew translated ahead by the engine (a card opened, the next episode) when no addon has Hebrew for it. */
    fun warmTranslation(type: String, videoId: String, title: String?, stream: String? = null, headers: Map<String, String> = emptyMap()) {
        if (!Regex("^(he|heb|iw)$", RegexOption.IGNORE_CASE).matches(s.settings.str("subtitlesLanguage") ?: "")) return
        scope.launch { runCatching { Http.request("POST", "$E/api/subtitles/translate/warm", jsonOf("type" to type, "id" to videoId, "title" to title, "stream" to stream, "h" to headers.takeIf { it.isNotEmpty() })) } }
    }
    /** The engine's Hebrew translation of the video's own English text track (1.4.8): polled like translatedUrl; none = it has none it can read. */
    fun videoTranslatedUrl(stream: String, headers: Map<String, String>, videoId: String = "", title: String = "") =
        "$E/api/subtitles/translate?stream=${enc(stream)}${if (headers.isEmpty()) "" else "&h=" + enc(JsonObject(headers.mapValues { kotlinx.serialization.json.JsonPrimitive(it.value) }).toString())}&id=${enc(videoId)}&title=${enc(title)}"
    /** Translation API keys (engine-wide, server/providers.js): every call answers the keys' public view (provider, model,
     *  last 4 characters), kept in server.translate. */
    suspend fun translateApi(method: String, path: String, body: Map<String, Any?>? = null): J {
        val r = Http.request(method, "$E/api/translate$path", body?.toJson()) as J
        (r.obj("translate") ?: r.takeIf { it.containsKey("keys") })?.let { t -> _s.update { it.copy(server = it.server.with("translate" to t)) } }
        return r
    }
    /** Engine-wide settings (all profiles). */
    suspend fun saveServer(patch: Map<String, Any?>) {
        val srv = Http.request("PUT", "$E/api/server", patch.toJson()) as J
        _s.update { it.copy(server = JsonObject(it.server + srv)) }
    }

    // ---- downloads (phone)
    suspend fun downloads() = (Http.get("$E/api/downloads") as JsonArray).map { it as J }
    suspend fun download(body: Map<String, Any?>) = Http.request("POST", "$E/api/downloads", body.toJson())
    suspend fun downloadAction(id: String, action: String) = if (action == "delete") Http.request("DELETE", "$E/api/downloads/$id") else Http.request("POST", "$E/api/downloads/$id/$action")
    fun downloadUrl(id: String, sub: Boolean = false) = "$E/downloads/$id${if (sub) ".srt" else ""}"

    // ---- engine calls the screens use directly
    suspend fun channels() = Http.get("$E/api/iptv/channels") as JsonArray
    suspend fun epg(ids: List<String>, from: Long, to: Long): J {
        val request = jsonOf("ids" to ids, "from" to from, "to" to to, "withStatus" to true)
        while (true) {
            val result = Http.request("POST", "$E/api/iptv/epg", request) as J
            val guide = result.obj("guide") ?: return result
            if (!result.bool("loading") || guide.values.any { it is JsonArray && it.isNotEmpty() }) return guide
            delay(1500) // cancellable when the user leaves or changes group
        }
    }
    suspend fun catchup(ch: String, start: Long, end: Long, wall: String) =
        Http.getObj("$E/api/iptv/catchup?ch=${enc(ch)}&start=$start&end=$end&wall=${enc(wall)}")
    suspend fun dvr(ch: String, viewer: String) = Http.request("POST", "$E/api/dvr", jsonOf("ch" to ch, "viewer" to viewer)) as J
    fun keepalive(id: String) = scope.launch { runCatching { Http.request("POST", "$E/api/live/$id/keepalive") } }
    fun release(id: String) = scope.launch { runCatching { Http.request("POST", "$E/api/live/$id/release") } }
    suspend fun recordings() = Http.get("$E/api/recordings") as JsonArray
    suspend fun record(ch: String, title: String, start: Long, end: Long) = Http.request("POST", "$E/api/recordings", jsonOf("ch" to ch, "title" to title, "start" to start, "end" to end))
    suspend fun stopRecording(id: String) = Http.request("POST", "$E/api/recordings/$id/stop")
    suspend fun deleteRecording(id: String) = Http.request("DELETE", "$E/api/recordings/$id")
    suspend fun videoHash(url: String) = runCatching { Http.getObj("$E/api/hash?url=${enc(url)}") }.getOrNull()
    /** An addon subtitle file as cues [{start, end, text}] (seconds), decoded + RTL-fixed by the engine. */
    suspend fun subtitleCues(url: String, lang: String) = Http.get("$E/api/subtitles?url=${enc(url)}&lang=${enc(lang)}") as JsonArray
    fun recordingUrl(id: String) = "$E/recordings/$id"
    /** An addon subtitle file retimed to a reference that is in sync (start/end seconds): {cues, sync: {offset, scale, applied}}. */
    suspend fun alignSubtitles(url: String, lang: String, ref: List<Pair<Double, Double>>) = Http.request("POST", "$E/api/subtitles/align", JsonObject(mapOf(
        "url" to kotlinx.serialization.json.JsonPrimitive(url), "lang" to kotlinx.serialization.json.JsonPrimitive(lang),
        "ref" to JsonArray(ref.map { (a, b) -> JsonObject(mapOf("start" to kotlinx.serialization.json.JsonPrimitive(a), "end" to kotlinx.serialization.json.JsonPrimitive(b))) }),
    ))) as JsonObject
    /** The order the player tries sources in: server/rank.js (AnimeIL first, binge group, resolution vs seeders).
     *  Streams in addon order; the same list back unchanged if the engine can't answer. */
    suspend fun rankStreams(streams: List<J>, bg: String?): List<J> = if (streams.size < 2) streams else runCatching {
        val body = mutableMapOf<String, kotlinx.serialization.json.JsonElement>("streams" to JsonArray(streams))
        if (bg != null) body["bg"] = kotlinx.serialization.json.JsonPrimitive(bg)
        s.settings.int("maxQuality")?.let { body["maxRes"] = kotlinx.serialization.json.JsonPrimitive(it) }
        (Http.request("POST", "$E/api/streams/rank", JsonObject(body)) as JsonObject).objs("streams")
    }.getOrDefault(streams)
    /** Anime by its meta (genre Anime, Animation from Japan, kitsu/anilist/mal id): server/rank.js isAnime. */
    suspend fun isAnime(meta: J, id: String): Boolean = runCatching {
        (Http.request("POST", "$E/api/streams/rank", JsonObject(mapOf("meta" to meta, "id" to kotlinx.serialization.json.JsonPrimitive(id)))) as JsonObject).bool("anime")
    }.getOrDefault(false)
    /** Whether a source answers: its first bytes within 10 s (a torrent: peers found, data flowing). The player races sources
     *  with it. true = up, false = clearly dead (an error), null = no answer yet (slow, not dead). */
    suspend fun alive(url: String, headers: Map<String, String>, debrid: Boolean = false): Boolean? = runCatching {
        val h = if (headers.isEmpty()) "" else "&h=" + enc(JsonObject(headers.mapValues { kotlinx.serialization.json.JsonPrimitive(it.value) }).toString())
        val r = Http.getObj("$E/api/alive?url=${enc(url)}$h&debrid=${if (debrid) 1 else 0}")
        if (r.bool("ok")) true else if (r.str("error") == "timeout") null else false
    }.getOrNull()
}
