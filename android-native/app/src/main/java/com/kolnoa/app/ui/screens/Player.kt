package com.kolnoa.app.ui.screens

import androidx.compose.animation.ExitTransition
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.rounded.Check
import android.content.Intent
import android.net.Uri
import android.util.Log
import android.view.KeyEvent as AKey
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.material.icons.automirrored.rounded.List
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalConfiguration
import android.content.res.Configuration
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.awaitCancellation
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.clickable
import androidx.compose.foundation.border
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.navigation.NavHostController
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import com.kolnoa.app.data.*
import com.kolnoa.app.engine.Engine
import com.kolnoa.app.ui.*
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.serialization.json.JsonObject
import java.net.URLEncoder

private var nextAt = 0L // when the countdown played the next episode (logged against its first frame)
private const val SWITCH_AFTER = 10 // seconds a source gets to start before the next one is tried
private const val RACE = 2 // sources checked in the background while one is loading
/** What the engine's check said about a source: ok true = up, false = dead, null = running or no answer yet (slow, not
 *  dead); at = when it answered. */
private data class Check(val ok: Boolean?, val at: Long = 0)

private fun playable(s: J) = s.str("url") != null || s.str("infoHash") != null
fun streamPlayable(s: J) = playable(s)
// Some debrid errors are delivered as playable 30-second videos. Don't discard genuine short videos on other sources.
private val DEBRID = Regex("""torrentio|debrid|comet|mediafusion|/resolve/|\[RD(?:[+⚡]|\])""", RegexOption.IGNORE_CASE)
internal fun isDebrid(s: J) = s.str("url") != null &&
    listOf("name", "_addonName", "url").any { key -> s.str(key)?.let(DEBRID::containsMatchIn) == true }
fun debridClip(s: J?, durationMs: Long) = durationMs in 29_000L..31_000L && s != null && isDebrid(s)
/** The engine's check of a source (server/media.js alive), shared by Home's warm-up, the card and the player for 5 minutes: true = up,
 *  false = dead or a debrid "failed" 30-second clip (errorClip), null = no answer yet (slow, not dead). */
private val checkScope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.IO)
private val engineChecks = java.util.concurrent.ConcurrentHashMap<String, Pair<Long, kotlinx.coroutines.Deferred<Boolean?>>>()
fun engineCheck(s: J): kotlinx.coroutines.Deferred<Boolean?> {
    val now = System.currentTimeMillis()
    // Drop old URLs (which may contain credentials) even if the same title is never opened again.
    engineChecks.entries.forEach { (k, v) -> if (now - v.first >= 300_000) engineChecks.remove(k, v) }
    return engineChecks.compute(streamKey(s)) { _, old ->
        old ?: (now to checkScope.async { val (u, h) = streamUrl(s); Store.alive(u, h, isDebrid(s)) })
    }!!.second
}
/** A check with no answer (slow) is not kept: the card and the player ask again. */
fun dropSlowCheck(s: J) { engineChecks.remove(streamKey(s)) }
/** A debrid link reaches a player only after a positive check, including links identified by label alone. */
suspend fun preflight(s: J): Boolean = !isDebrid(s) || engineCheck(s).await() == true
fun streamKey(s: J) = s.str("infoHash")?.let { "${it.lowercase()}:${s.int("fileIdx") ?: ""}" } ?: s.str("url") ?: s.str("ytId") ?: s.toString()
fun streamName(s: J) = (s.str("name") ?: s.str("_addonName") ?: "Stream").replace(Regex("\\s*\\n\\s*"), " ")
fun streamDetail(s: J) = (s.str("description") ?: s.str("title") ?: if (s.str("infoHash") != null) "Torrent" else "Direct link").lines().filter { it.isNotBlank() }.take(2).joinToString(" · ")

/** Where the player reads a stream: torrents through the engine, direct links with the addon's headers. */
fun streamUrl(s: J): Pair<String, Map<String, String>> {
    s.str("infoHash")?.let { hash ->
        val tr = s.strs("sources").filter { it.startsWith("tracker:") }.joinToString("&") { "tr=" + URLEncoder.encode(it, "UTF-8") }
        return "${Engine.BASE}/torrent/${hash.lowercase()}/${s.int("fileIdx") ?: ""}${if (tr.isEmpty()) "" else "?$tr"}" to emptyMap()
    }
    val h = s.obj("behaviorHints")?.obj("proxyHeaders")?.obj("request")?.mapNotNull { (k, v) -> (v as? kotlinx.serialization.json.JsonPrimitive)?.content?.let { k to it } }?.toMap() ?: emptyMap()
    return s.str("url")!! to h
}

/** auto: machine-translated (Hen's translate addon, or the engine translating an English file). */
/** video: the engine's translation of the video's own English track (1.4.8), not of an addon file. */
private data class Sub(val url: String, val lang: String, val origin: String, val auto: Boolean = false, val video: Boolean = false)
/** AnimeIL's videos carry their Hebrew subtitles (burned in or a track of their own): no subtitle addon, no translation. */
fun isAnimeIL(s: J) = listOfNotNull(s.str("_addonName"), s.str("name")).any { Regex("anime\\s*il", RegexOption.IGNORE_CASE).containsMatchIn(it) }
/** The video has an English subtitle track made of text (SubRip, SSA/ASS, WebVTT, tx3g), not pictures (PGS, VobSub). */
fun hasEnglishText(player: androidx.media3.exoplayer.ExoPlayer) = player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }.any { g ->
    (0 until g.length).any { i -> val f = g.getTrackFormat(i); val m = "${f.sampleMimeType} ${f.codecs}"
        sameLang(f.language, "eng") && (f.selectionFlags and C.SELECTION_FLAG_FORCED) == 0 &&
            Regex("x-ssa|x-subrip|vtt|tx3g|x-media3-cues|ttml").containsMatchIn(m) && !Regex("pgs|vobsub|dvb", RegexOption.IGNORE_CASE).containsMatchIn(m) }
}
private val TRANSLATOR = Regex("translat", RegexOption.IGNORE_CASE)
const val AUTO_HE = "עברית · תרגום אוטומטי" // the engine's; the menu shows which engine translated it once it says (autoBy)
private const val HOME_ADDON = "עברית · תוסף התרגום הביתי" // Hen's translate addon on his PC
private val DRIFT = listOf(0 to 0, 3 to 2, -2 to 3, -3 to -2, 2 to -3)
private fun skipLabel(kind: String) = when (kind) { "recap" -> "Skip recap"; "credits" -> "Skip credits"; else -> "Skip intro" }

/**
 * Movies and episodes. Picks the source by itself — the resumed stream, then the addons' streams in server/rank.js order
 * (same binge group first for the next episode). One that errors or doesn't start within 10 s is replaced by the
 * next; "Source" switches by hand, keeping the position.
 */
@Composable
fun PlayerScreen(nav: NavHostController, type: String, id: String, videoId: String, startArg: Double?, givenB64: String?, panelArg: String? = null) {
    val st by Store.state.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    val tv = LocalTv.current
    val scope = rememberCoroutineScope()
    // From the preview card: its player, already playing this stream or still loading it.
    val adopted = remember { Handoff.take("$type/$id/$videoId") }
    val player = remember { adopted?.player ?: Players.create(ctx) }
    // Phone: the card's playing picture flew into the landscape screen; it stays this screen's picture (no backdrop over it).
    val flown = adopted?.flown == true && adopted.hasFrame
    var keep by remember { mutableStateOf(flown) }
    // Its very picture comes along (BobTV Carried): the card's SurfaceTexture is shown here, the decoder never switches surface.
    val carried = remember { if (flown) adopted?.texture?.takeIf { it.isAvailable && it.surfaceTexture != null } else null }
    var handedBack by remember { mutableStateOf(false) } // (phone: Back gave this player to the card again)
    DisposableEffect(Unit) { onDispose { if (!handedBack) player.release() } }
    Immersive()
    LaunchedEffect(Unit) { LiveWarm.release() } // a film takes over: the channel warmed at launch is given back

    // ---- what to play
    val item = remember { Store.s.library[id] }
    val itemState = item?.obj("state")
    val resuming = itemState?.str("video_id") == videoId && (itemState?.num("timeOffset") ?: 0.0) > 0
    val startAt = remember { mutableDoubleStateOf(startArg ?: if (resuming) itemState?.num("timeOffset") ?: 0.0 else 0.0) }
    val given = remember {
        givenB64?.let(::unb64) ?: if (resuming && startAt.doubleValue > 0) itemState?.obj("lastStream")?.takeIf { it.str("videoId") == videoId }?.obj("stream") else null
    }
    // Phone, from a card: its details (the backdrop is on screen at once) and where Back goes.
    val back = remember { Preview.back.also { Preview.back = null }?.takeIf { it.str("id") == id } }
    var meta by remember { mutableStateOf(back) }
    LaunchedEffect(Unit) { meta = runCatching { Addons.meta(st.addons, type, id) }.getOrNull() ?: meta ?: OfflineMeta.meta?.takeIf { it.str("id") == id } }
    val videos = remember(meta) { sortVideos(meta?.objs("videos") ?: emptyList()) }
    val video = videos.firstOrNull { it.str("id") == videoId }
    val next = remember(videos) {
        val i = videos.indexOfFirst { it.str("id") == videoId }
        if (i < 0) null else videos.drop(i + 1).firstOrNull { ((it.int("season") ?: 0) == 0) == ((videos[i].int("season") ?: 0) == 0) && released(it) }
    }
    val title = (meta?.str("name") ?: given?.str("name") ?: "") + (video?.let { " · ${episodeLabel(it)} ${it.str("title") ?: it.str("name") ?: ""}" } ?: "")

    var list by remember { mutableStateOf(if (given != null) listOf(given) else null as List<J>?) }
    var idx by remember { mutableIntStateOf(0) }
    // The card already faded in this frame. Do not play the loading overlay again on handoff.
    var started by remember { mutableStateOf(adopted?.hasFrame == true) }
    var frameHere by remember { mutableStateOf(carried != null) } // a frame drawn on this screen's own surface
    var tracksKnown by remember { mutableStateOf(false) } // the source's tracks are read (during loading, before it plays)
    var loadedKey by remember { mutableStateOf<String?>(null) } // the source the player was given (load / the adopted preview)
    var exhausted by remember { mutableStateOf(false) }
    var left by remember { mutableIntStateOf(SWITCH_AFTER) }
    LaunchedEffect(Unit) {
        if (type == "tv") { if (list == null) list = emptyList(); return@LaunchedEffect } // catch-up / recordings: only the given stream
        val bg = PlayerPrefs.bingeGroup.also { PlayerPrefs.bingeGroup = null }
        val seen = HashSet<String>(given?.let { listOf(streamKey(it)) } ?: emptyList())
        val got = mutableListOf<J>()
        var ready = given != null
        val flushAt = mutableLongStateOf(0L)
        suspend fun flush() {
            ready = true
            val batch = got.sortedWith(compareBy({ it.int("_o") ?: 0 }, { it.int("_i") ?: 0 }))
            got.clear()
            val add = Store.rankStreams(batch, bg).filter { seen.add(streamKey(it)) }
            list = (list ?: emptyList()) + add
            Log.i(PlayerLog.TAG, "sources ${list?.size} first=${list?.firstOrNull()?.str("_addonName")}")
        }
        // Anime: AnimeIL (Hebrew subtitles) goes first (server/rank.js), so its answer is waited for, up to 15 s.
        val ail = st.addons.firstOrNull { Regex("anime\\s*il", RegexOption.IGNORE_CASE).containsMatchIn(it.name) && it.supports("stream", type, videoId) }
        var ailDone = ail == null
        var anime = false
        if (ail != null) launch { anime = runCatching { Store.isAnime(Addons.meta(st.addons, type, id), id) }.getOrDefault(false) }
        val t0 = System.currentTimeMillis()
        launch {
            while (!ready) {
                delay(250)
                val waitAil = anime && !ailDone && System.currentTimeMillis() - t0 < 15_000
                if (flushAt.longValue in 1..System.currentTimeMillis() && !waitAil) flush()
            }
        }
        Addons.all(st.addons, "stream", type, videoId) { a, res ->
            if (a == ail) ailDone = true
            val o = st.addons.indexOf(a)
            res?.objs("streams")?.filter(::playable)?.forEachIndexed { i, s -> got += s.with("_addon" to a.transportUrl, "_addonName" to a.name, "_o" to o, "_i" to i) }
            if (ready) flush() else if (got.isNotEmpty() && flushAt.longValue == 0L) flushAt.longValue = System.currentTimeMillis() + 5000 // slower, higher-priority addons get a moment
        }
        flush()
    }
    val stream = list?.getOrNull(idx)
    // Listeners and loops outlive a composition: they read these.
    val streamNow by rememberUpdatedState(stream)
    val nextNow by rememberUpdatedState(next)
    // The next episode made ready before the credits (below): its source, and a player already loading it (not a torrent).
    val pre = remember { arrayOfNulls<Pair<J, androidx.media3.exoplayer.ExoPlayer?>>(1) }
    val goNext = {
        nextNow?.let { n ->
            val nid = n.str("id")!!
            PlayerPrefs.bingeGroup = streamNow?.obj("behaviorHints")?.str("bingeGroup")
            val p = pre[0]?.takeIf { it.first.str("_for") == nid }; pre[0] = null
            p?.second?.let { Handoff.give(Handoff.Given(it, "$type/$id/$nid", streamKey(p.first), false)) }
            nextAt = android.os.SystemClock.elapsedRealtime()
            Log.i(PlayerLog.TAG, "next episode: ${if (p == null) "not preloaded" else if (p.second == null) "source resolved" else "player preloaded state=${p.second!!.playbackState}"}")
            nav.navigate(Routes.player(type, id, nid, stream = p?.first?.let { b64(it) })) { popUpTo(nav.currentBackStackEntry!!.destination.id) { inclusive = true } }
        }
    }

    // ---- subtitles from addons (+ the stream's own); the profile's language is chosen automatically.
    // An addon file is drawn from the engine's cues (ExtSubtitles), so choosing one never reloads the media.
    var subs by remember { mutableStateOf<List<Sub>>(emptyList()) }
    var subsDone by remember { mutableStateOf(false) }
    var subSel by remember { mutableStateOf<Sub?>(null) }
    var cues by remember { mutableStateOf<List<SubCue>>(emptyList()) }
    var autoBy by remember { mutableStateOf<String?>(null) } // "עברית · Gemini 2.5 Flash": who translated the engine's file
    var subError by remember { mutableStateOf<String?>(null) } // why the chosen subtitles show nothing (the menu says it, Try again)
    var subRetry by remember { mutableIntStateOf(0) }
    val ail = stream?.let(::isAnimeIL) == true
    var videoFailed by remember(stream?.let(::streamKey)) { mutableStateOf(false) } // its own English can't be read: an addon's file
    LaunchedEffect(stream?.let(::streamKey), loadedKey) {
        val s = stream ?: return@LaunchedEffect
        subsDone = false
        val own = s.objs("subtitles").mapNotNull { x -> x.str("url")?.let { Sub(it, x.str("lang") ?: "und", streamName(s)) } }
        subs = own
        // AnimeIL (1.4.8): no subtitle addon is asked (Wyzie's quota); another source picked mid-play gets the usual round.
        if (isAnimeIL(s)) Log.i(PlayerLog.TAG, "AnimeIL: Hebrew in the video, no subtitle addons")
        else if (type != "tv") {
            // Only hash the source accepted by the player, never a rejected debrid clip.
            if (loadedKey != streamKey(s)) return@LaunchedEffect
            val (url, _) = streamUrl(s)
            val extra = mutableMapOf<String, String>()
            s.obj("behaviorHints")?.str("filename")?.let { extra["filename"] = it }
            Store.videoHash(url)?.let { h -> h.str("hash")?.let { extra["videoHash"] = it }; h.long("size")?.let { extra["videoSize"] = it.toString() } }
            val found = own.toMutableList()
            Addons.all(st.addons, "subtitles", type, videoId, extra) { a, res ->
                // A translate addon's files are machine-translated Hebrew (Hen's: "Auto Subtitle Translate"), whatever code they carry.
                val tr = TRANSLATOR.containsMatchIn(a.name)
                res?.objs("subtitles")?.forEach { x -> x.str("url")?.let { found += if (tr) Sub(it, "heb", HOME_ADDON, true) else Sub(it, x.str("lang") ?: "und", a.name) } }
                subs = found.toList()
            }
        }
        subsDone = true
    }
    /**
     * The engine's Hebrew translation (added to the list): of the video's own English text track (same release, exact
     * timing: preferred), or with file = true of the best English addon file; null when there is nothing to translate.
     */
    fun machineHebrew(file: Boolean = false): Sub? {
        if (!file) {
            if (videoFailed || type == "tv" || !hasEnglishText(player)) return null
            subs.firstOrNull { it.video }?.let { return it }
            val (u, h) = streamUrl(stream ?: return null)
            if (Regex("\\.m3u8($|\\?)").containsMatchIn(u)) return null
            return Sub(Store.videoTranslatedUrl(u, h, videoId, meta?.str("name") ?: ""), "heb", AUTO_HE, true, video = true).also { subs = subs + it }
        }
        subs.firstOrNull { it.auto && it.origin == AUTO_HE && !it.video }?.let { return it }
        val en = subs.firstOrNull { sameLang(it.lang, "eng") && !it.auto } ?: return null
        return Sub(Store.translatedUrl(en.url, en.lang, videoId, meta?.str("name") ?: ""), "heb", AUTO_HE, true).also { subs = subs + it }
    }
    // While an addon file is drawn, the video's own track (English first) keeps decoding, hidden: its cue times, seen as it
    // plays, are the reference the file is lined up with (addon files are often seconds off, or for another frame rate).
    var refHidden by remember { mutableStateOf(false) }
    val refCues = remember { mutableStateListOf<Pair<Double, Double>>() }
    var syncNote by remember { mutableStateOf<String?>(null) }
    fun toCues(a: kotlinx.serialization.json.JsonArray) = a.map { it as J }.map { c ->
        SubCue(((c.num("start") ?: 0.0) * 1000).toLong(), ((c.num("end") ?: 0.0) * 1000).toLong(), (c.str("text") ?: "").replace(Regex("</?[ibu]>"), ""))
    }
    LaunchedEffect(subSel, loadedKey, subRetry) { // a new source (the start-up race) has its own tracks and file to read
        cues = emptyList(); refCues.clear()
        // Off, or the file's own track picked: the reference track (if any) stays selected and simply shows.
        val s = subSel ?: run { refHidden = false; Log.i(PlayerLog.TAG, "external subtitles off"); return@LaunchedEffect }
        // The addon file may be picked before the video's own tracks are known (a slow start): wait for them, or the
        // reference is missed and nothing gets synced.
        for (i in 0 until 120) { if (!player.currentTracks.isEmpty) break; delay(500) }
        val ref = if (s.video) null else referenceText(player, s.lang) // (the video's own track translated: nothing to line up)
        if (ref == null) disableText(player) // the file's own subtitles off while an addon's are drawn
        else player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            .setOverrideForType(androidx.media3.common.TrackSelectionOverride(ref.first, ref.second)).build()
        refHidden = ref != null
        Log.i(PlayerLog.TAG, "external subtitles lang=${s.lang} origin=${s.origin} reference=${ref?.let { it.first.getFormat(it.second).language }}")
        cues = if (s.origin == AUTO_HE) {
            // The engine's translation shows as it is made, from where the viewer is first (polled; a seek reorders it).
            var got = emptyList<SubCue>()
            var fails = 0; var err: String? = null
            while (true) {
                // (an engine that doesn't answer for a moment, busy downloading the file: asked again, given up after ~10 s)
                val r = runCatching { Store.translatedSoFar(s.url, player.currentPosition / 1000.0) }
                    .onFailure { err = it.message }.getOrNull() ?: if (++fails < 5) { delay(2000); continue } else break
                fails = 0
                r.str("error")?.let { err = it }
                got = (r["cues"] as? kotlinx.serialization.json.JsonArray)?.let(::toCues) ?: got
                // The video's own English can't be read (or failed with nothing shown): an addon's English file, else the translate addon.
                if (s.video && (r.bool("none") || err != null && got.isEmpty())) {
                    Log.i(PlayerLog.TAG, "video track translation: ${if (r.bool("none")) "no readable English track" else err} - addon file instead")
                    videoFailed = true
                    (machineHebrew(true) ?: subs.firstOrNull { it.auto && it.origin != AUTO_HE })?.let { subSel = it; return@LaunchedEffect }
                    subError = "No Hebrew subtitles, and no English file to translate"; subSel = null; return@LaunchedEffect
                }
                r.str("by")?.let { autoBy = it }
                // A weaker engine did part of it (the key busy or out of quota): said once, the menu names it too.
                if (r.bool("done") && r.bool("free") && (r["engines"] as? kotlinx.serialization.json.JsonArray)?.isNotEmpty() == true)
                    android.widget.Toast.makeText(ctx, "חלק מהכתוביות תורגמו בתרגום החינמי (Gemini עמוס). יתורגם שוב בפתיחה הבאה.", android.widget.Toast.LENGTH_LONG).show()
                if (r.bool("done") || r.str("error") != null) break
                cues = got
                delay(if (got.isEmpty()) 700 else 2000) // (the first lines are on screen as soon as they exist)
            }
            Log.i(PlayerLog.TAG, "engine translation: ${got.size} lines by $autoBy${err?.let { " error=$it" } ?: ""}")
            if (got.isEmpty()) subError = "The Hebrew translation failed${err?.let { ": $it" } ?: ""}"
            got
        } else runCatching { toCues(Store.subtitleCues(s.url, s.lang)) }.getOrDefault(emptyList())
        // The translate addon answers "translating…" (a line or two) until its file is ready: the engine translates instead.
        if (s.auto && s.origin != AUTO_HE && cues.size < 20) (machineHebrew() ?: machineHebrew(true))?.let { Log.i(PlayerLog.TAG, "translate addon not ready: engine translation"); subSel = it; return@LaunchedEffect }
        // 1.4.6: never nothing on screen while something exists. The translation failed: the English file it was made from;
        // any file that can't be read: the video's own track (the hidden reference) shows. The menu says what happened.
        if (cues.isEmpty()) {
            if (subError == null) subError = "Couldn't load ${s.origin}"
            val en = subs.firstOrNull { sameLang(it.lang, "eng") && !it.auto }
            if (s.video) videoFailed = true
            if (s.origin == AUTO_HE && en != null) { Log.i(PlayerLog.TAG, "translation failed: English shown"); subSel = en; return@LaunchedEffect }
            refHidden = false
            return@LaunchedEffect
        }
        if (s.origin == AUTO_HE || !s.auto) subError = null
        if (ref == null && cues.isNotEmpty() && !s.video) syncNote = "Subtitles not synced: the video has no subtitles of its own to compare with"
        if (ref == null || cues.isEmpty()) return@LaunchedEffect
        // The reference is read from the file itself, from the loading screen on and a few minutes ahead of the picture
        // (and what earlier viewing read is remembered per video), so the match is recomputed all the way through:
        // another cut of the episode changes the shift partway. Cues seen while playing add to it (and stand in for a
        // stream that can't be read ahead: HLS, a file with no index).
        val orig = cues
        val fmt = ref.first.getFormat(ref.second)
        val src = stream ?: return@LaunchedEffect
        val key = "${src.str("infoHash")?.let { h -> "$h:${src.int("fileIdx") ?: ""}" } ?: src.obj("behaviorHints")?.str("filename") ?: streamKey(src)}#${fmt.id ?: fmt.language}"
        val (stored, storedSpans) = RefStore.load(ctx, key)
        refCues.addAll(stored)
        var spans = storedSpans; var boundaries = emptyList<Double>(); var fresh = false
        fun distinct() = refCues.distinctBy { (it.first * 10).toLong() }.sortedBy { it.first }
        val (url, headers) = streamUrl(src)
        if (!Regex("\\.m3u8($|\\?)").containsMatchIn(url)) launch {
            val reader = RefReader(ctx, url, headers, fmt)
            val torrent = src.str("infoHash") != null
            var failures = 0
            while (failures < 5) {
                val end = if (player.duration > 0) player.duration / 1000.0 else Double.MAX_VALUE
                val bps = if (reader.length > 0 && end < Double.MAX_VALUE) reader.length / end else 1e6
                val win = (150e6 / bps).coerceIn(90.0, 600.0) // a few hundred MB at most per read
                // A torrent is read from the engine's own copy (the player needs those pieces anyway); a big file over plain
                // HTTP is downloaded twice, so there every third window is read, and the gaps only where the shift changes.
                val step = if (torrent || bps < 2.5e6) win else 3 * win
                val job = nextRead(spans, player.currentPosition / 1000.0, win, maxOf(300.0, 2 * win), step, end, boundaries)
                if (job == null) { delay(2000); continue }
                val got = runCatching { runInterruptible(kotlinx.coroutines.Dispatchers.IO) { reader.read(job.first, job.second) } }
                got.exceptionOrNull()?.let { if (it is kotlinx.coroutines.CancellationException) throw it }
                val lines = got.getOrNull()
                if (got.isSuccess && lines == null) { Log.i(PlayerLog.TAG, "subtitle reference: the file can't be read ahead"); break }
                if (lines == null) { Log.i(PlayerLog.TAG, "subtitle reference read failed: ${got.exceptionOrNull()}"); delay(5000L * ++failures); continue }
                failures = 0
                Log.i(PlayerLog.TAG, "subtitle reference ${job.first.toInt()}-${job.second.toInt()} s: ${lines.size} lines")
                refCues.addAll(lines); spans = addSpan(spans, job); fresh = true
                RefStore.save(ctx, key, distinct(), spans)
            }
        }
        var sent = 0; var last: String? = null; var warned = false
        while (true) {
            val list = distinct()
            if (list.size < 12 || list.size == sent || (list.size < sent + 15 && !fresh)) { delay(1000); continue }
            sent = list.size; fresh = false
            RefStore.save(ctx, key, list, spans)
            val r = runCatching { Store.alignSubtitles(s.url, s.lang, list) }.getOrNull() ?: continue
            val sync = r.obj("sync") ?: continue
            if (!sync.bool("confident")) {
                if (last == null && !warned && list.size >= 80) { warned = true; syncNote = "Subtitles not synced: no sure match with the video's own subtitles, adjust the delay if needed" }
                continue
            }
            val segs = sync.objs("segments")
            val sig = segs.joinToString { "${(it.num("from") ?: 0.0).toLong()}:${((it.num("offset") ?: 0.0) * 10).toLong()}" } + "x${sync.num("scale")}"
            if (sig == last) continue
            val first = last == null
            last = sig
            boundaries = segs.drop(1).map { (sync.num("scale") ?: 1.0) * (it.num("from") ?: 0.0) + (it.num("offset") ?: 0.0) }
            Log.i(PlayerLog.TAG, "subtitle sync $sync")
            cues = if (sync.bool("applied")) toCues(r["cues"] as kotlinx.serialization.json.JsonArray) else orig
            fun f(o: Double) = "${if (o > 0) "+" else ""}${String.format(java.util.Locale.US, "%.1f", o)} s"
            val what = if (segs.size == 1) f(segs[0].num("offset") ?: 0.0) else "${segs.size} parts, ${f(segs.first().num("offset") ?: 0.0)} … ${f(segs.last().num("offset") ?: 0.0)}"
            if (sync.bool("applied")) syncNote = (if (first) "Subtitles synced to the video" else "Subtitles re-synced") + " ($what${if (sync.num("scale") != 1.0) ", frame rate" else ""})"
        }
    }
    LaunchedEffect(syncNote) { if (syncNote != null) { delay(6000); syncNote = null } }
    DisposableEffect(Unit) {
        var open = -1.0
        val l = object : Player.Listener {
            override fun onCues(g: androidx.media3.common.text.CueGroup) {
                if (!refHidden) { open = -1.0; return }
                val t = (if (g.presentationTimeUs != C.TIME_UNSET) g.presentationTimeUs / 1000 else player.currentPosition) / 1000.0
                if (open >= 0 && t > open) refCues += open to t
                open = if (g.cues.isNotEmpty()) t else -1.0
            }
        }
        player.addListener(l)
        onDispose { player.removeListener(l) }
    }

    // ---- load the current source
    fun load(keepPosition: Boolean) {
        val s = stream ?: return
        s.str("ytId")?.let { yt ->
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$yt"))) }
            (nav.context.findActivity() as? com.kolnoa.app.PlayerActivity)?.takeIf { nav.previousBackStackEntry == null }?.finish() ?: nav.popBackStack(); return
        }
        val (url, headers) = streamUrl(s)
        val pos = if (keepPosition) player.currentPosition else (startAt.doubleValue * 1000).toLong()
        player.setMediaSource(Players.source(ctx, url, headers), pos)
        player.prepare()
        player.playWhenReady = true
        loadedKey = streamKey(s)
    }
    // Auto subtitles. The player itself starts the file's own track in the default language (Players.create); otherwise
    // the first addon file in it, as soon as one arrives. The fallback language waits until every addon has answered.
    var autoSubDone by remember(idx) { mutableStateOf(false) }
    LaunchedEffect(subs, subsDone, tracksKnown) { // during loading: the addon file's sync starts before the picture
        if (autoSubDone || !tracksKnown && player.currentTracks.isEmpty) return@LaunchedEffect // (an adopted preview knows its tracks already)
        val primary = st.settings.str("subtitlesLanguage")?.takeIf { it.isNotBlank() }
        val secondary = st.settings.str("subtitlesSecondary")?.takeIf { it.isNotBlank() }
        val embedded = player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }.flatMap { g -> (0 until g.length).map { g.getTrackFormat(it).language } }
        if (primary == null || embedded.any { sameLang(it, primary) }) { autoSubDone = true; return@LaunchedEffect }
        // AnimeIL: its Hebrew is burned in (a Hebrew track would have been chosen just above): no other subtitles over it.
        if (ail) { autoSubDone = true; subSel = null; disableText(player); Log.i(PlayerLog.TAG, "AnimeIL: subtitles in the video"); return@LaunchedEffect }
        subs.firstOrNull { sameLang(it.lang, primary) && !it.auto }?.let { subSel = it; autoSubDone = true; return@LaunchedEffect }
        if (!subsDone) return@LaunchedEffect
        autoSubDone = true
        // No Hebrew made by people: machine-translated Hebrew, from the video's own English track first, else the translate
        // addon's, else the engine's from an addon's English file.
        if (sameLang(primary, "heb")) (machineHebrew() ?: subs.firstOrNull { it.auto && !it.video } ?: machineHebrew(true))?.let { subSel = it; return@LaunchedEffect }
            ?: run { subError = "No Hebrew subtitles, and no English file to translate"; Log.i(PlayerLog.TAG, "no Hebrew and nothing to translate: ${subs.map { it.lang }}") }
        if (secondary == null) return@LaunchedEffect
        if (embedded.any { sameLang(it, secondary) }) player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setPreferredTextLanguage(secondary).build()
        else subs.firstOrNull { sameLang(it.lang, secondary) }?.let { subSel = it }
    }

    // ---- failures: an error, or no start within 10 s, moves to the warmed-up source that answered first (the race),
    // else the next one not known dead. The next few are checked by the engine while one loads.
    val checks = remember { mutableStateMapOf<String, Check>() }
    val tried = remember { mutableSetOf<Int>() }
    fun untried(): List<Int> {
        val l = list ?: return emptyList()
        return l.indices.filter { it != idx && it !in tried && checks[streamKey(l[it])]?.ok != false }
    }
    fun nextUp(): Int {
        val l = list ?: return -1
        val c = untried()
        return c.filter { checks[streamKey(l[it])]?.ok == true }.minByOrNull { checks[streamKey(l[it])]!!.at } ?: c.firstOrNull() ?: -1
    }
    fun pick(i: Int, auto: Boolean) {
        if (player.currentPosition > 5000 && !debridClip(streamNow, player.duration)) startAt.doubleValue = player.currentPosition / 1000.0
        started = false; exhausted = false
        if (!auto) {
            tried.clear()
            checks.entries.removeAll { it.value.ok == false }
            list?.getOrNull(i)?.let { engineChecks.remove(streamKey(it)) }
        }
        val n = list?.size ?: 0
        if (i in 0 until n) idx = i else if (auto) exhausted = true
    }
    fun failed() { keep = false; tried += idx; pick(nextUp(), true) }
    LaunchedEffect(list, exhausted) {
        if (exhausted && untried().isNotEmpty()) pick(nextUp(), true)
    }
    LaunchedEffect(stream?.let(::streamKey), idx) {
        if (stream == null) return@LaunchedEffect
        // (Not a card's player that is idle: not prepared yet, or failed. Play starts nothing there; it loads like any other.)
        if (adopted != null && loadedKey == null && streamKey(stream) == adopted.streamKey && player.playbackState != Player.STATE_IDLE) {
            loadedKey = adopted.streamKey
            player.volume = if (tv || flown) 1f else 0f; player.playWhenReady = true // (phone: the sound comes with the picture)
            Log.i(PlayerLog.TAG, "adopted pos=${player.currentPosition} state=${player.playbackState} muted=${player.volume == 0f}")
            started = adopted.hasFrame // audio alone can play even when the decoder can't show this video
            return@LaunchedEffect
        }
        started = false
        // Debrid link: the engine checks it first (the race below has mostly done it already), so a "failed" clip or a dead
        // link is passed over before the player shows or plays anything. The 10 s no-picture swap stays the last resort.
        if (!preflight(stream)) { Log.i(PlayerLog.TAG, "preflight: skipped #$idx ${streamName(stream)}"); checks[streamKey(stream)] = Check(false, System.currentTimeMillis()); failed(); return@LaunchedEffect }
        load(false)
    }
    LaunchedEffect(list, idx, started, exhausted) {
        val l = list ?: return@LaunchedEffect
        if (started || exhausted) return@LaunchedEffect
        for (j in untried().take(RACE)) {
            val s = l[j]; val k = streamKey(s)
            if (k in checks || s.str("ytId") != null) continue
            checks[k] = Check(null)
            scope.launch { checks[k] = Check(engineCheck(s).await(), at = System.currentTimeMillis()) }
        }
    }
    DisposableEffect(Unit) {
        val l = object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) { if (!handedBack && (!started || error.errorCode in 2000..2999)) failed() }
            override fun onRenderedFirstFrame() {
                if (handedBack) return // (the card's own first frame: this screen is closing)
                // Audio can advance while the video decoder is stuck. Only a picture stops the timer.
                if (!debridClip(streamNow, player.duration)) { started = true; frameHere = true }
                if (nextAt > 0) { Log.i(PlayerLog.TAG, "next episode first frame ${android.os.SystemClock.elapsedRealtime() - nextAt} ms after the countdown"); nextAt = 0 }
                // A card handed this player on: its picture is on this screen now, the card can go (flown: a few frames
                // later, the surface shows a frame a little after it was rendered; sooner, the screen went black for two).
                if (keep) scope.launch { repeat(4) { withFrameNanos {} }; Preview.req = null } else Preview.req = null
            }
            override fun onTracksChanged(tracks: androidx.media3.common.Tracks) { tracksKnown = !tracks.isEmpty }
            override fun onPlaybackStateChanged(state: Int) {
                if (handedBack) return
                // Watch can be pressed before the card has even learned the duration.
                if ((state == Player.STATE_READY || state == Player.STATE_ENDED) && debridClip(streamNow, player.duration)) {
                    player.pause()
                    failed()
                    return
                }
                if (state == Player.STATE_ENDED) {
                    saveNow(player, meta, videoId, given, streamNow, nextNow, finished = true)
                    if (Store.s.settings.str("autoplayNext") != "false") goNext()
                }
            }
        }
        player.addListener(l)
        onDispose { player.removeListener(l) }
    }
    LaunchedEffect(idx, started, exhausted, stream != null) {
        if (started || exhausted || stream == null) return@LaunchedEffect
        for (s in SWITCH_AFTER downTo 1) { left = s; delay(1000) }
        left = 0
        // Out of time: move on, unless nothing else is left to try (then this one gets all the time it needs).
        while (untried().isEmpty()) delay(1000)
        failed()
    }

    // ---- clock + progress saving
    var pos by remember { mutableLongStateOf(0L) }
    var dur by remember { mutableLongStateOf(0L) }
    var playing by remember { mutableStateOf(false) }
    var buffering by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        var n = 0
        while (true) {
            pos = player.currentPosition; dur = player.duration.coerceAtLeast(0); playing = player.isPlaying
            buffering = player.playbackState == Player.STATE_BUFFERING || player.playbackState == Player.STATE_IDLE
            if (++n % 20 == 0 && player.isPlaying) saveNow(player, meta, videoId, given, streamNow, nextNow)
            delay(500)
        }
    }
    DisposableEffect(Unit) { onDispose { saveNow(player, meta, videoId, given, streamNow, nextNow) } }

    // ---- skip intro / recap / credits (IntroDB, AniSkip, the file's chapters) and Up next with a countdown (BobTV)
    var marks by remember { mutableStateOf<List<J>>(emptyList()) }
    var skipUsed by remember { mutableStateOf<J?>(null) }
    var upNextHidden by remember { mutableStateOf(false) }
    LaunchedEffect(loadedKey, dur > 0) {
        val s = stream ?: return@LaunchedEffect
        if (type == "tv" || dur <= 0 || loadedKey != streamKey(s)) return@LaunchedEffect
        val anime = runCatching { meta?.let { Store.isAnime(it, id) } }.getOrNull() == true
        val (u, h) = streamUrl(s)
        marks = Store.skips(videoId, anime, dur / 1000.0, u, h)
        Log.i(PlayerLog.TAG, "skip marks $marks")
    }
    val sec = pos / 1000.0
    val skipNow = if (!started || dur <= 0) null else marks.firstOrNull { it.str("kind") != "credits" && sec >= (it.num("start") ?: 0.0) && sec < (it.num("end") ?: 0.0) - 2 && it != skipUsed }
    // Auto skip intro (Settings > Playback): intro and recap marks skip by themselves, "Intro skipped · Back" for 5 s.
    // Credits: Auto skip credits below (or the Up next card).
    var autoSkipped by remember { mutableStateOf<J?>(null) }
    LaunchedEffect(skipNow) {
        val m = skipNow ?: return@LaunchedEffect
        if (Store.s.settings.str("autoSkipIntro") != "true") return@LaunchedEffect
        skipUsed = m; autoSkipped = m
        player.seekTo(((m.num("end") ?: 0.0) * 1000).toLong().coerceAtMost(maxOf(0, player.duration - 500)))
        Log.i(PlayerLog.TAG, "auto skipped ${m.str("kind")} ${m.num("start")}-${m.num("end")}")
    }
    LaunchedEffect(autoSkipped) { if (autoSkipped != null) { delay(5000); autoSkipped = null } }
    // The next episode's Hebrew is translated while this one plays (when no addon has Hebrew for it).
    // (not AnimeIL; not when this one's Hebrew is from its own track: the next one is then warmed from its source, below)
    LaunchedEffect(next?.str("id"), started, autoSubDone, subSel?.video) {
        if (started && autoSubDone && !ail && subSel?.video != true) next?.str("id")?.let { Store.warmTranslation(type, it, meta?.str("name")) }
    }
    // Up next: from the credits mark (else the last 20 s), counting down 15 s of playback, then the next episode.
    val creditsAt = marks.firstOrNull { it.str("kind") == "credits" }?.num("start")?.let { (it * 1000).toLong() }?.takeIf { it in 60_000 until dur }
    val upFrom = creditsAt ?: (dur - 20_000)
    // Auto skip credits (Settings > Playback): "Next episode in 5 s" at the credits; a tap (OK on TV) cancels it.
    val autoCredits = Store.s.settings.str("autoSkipCredits") == "true"
    val nextOn = autoCredits || Store.s.settings.str("autoplayNext") != "false"
    val upNext = next != null && started && dur > 120_000 && pos in upFrom until dur && !upNextHidden && nextOn
    // The 15 s count from where the card appeared (a seek deep into the credits still gets the whole count).
    val upHeld = remember { longArrayOf(-1) } // (not state: written while composing)
    if (!upNext) upHeld[0] = -1 else if (upHeld[0] < 0) upHeld[0] = pos
    val upStart = upHeld[0].takeIf { it >= 0 }
    val upAt = minOf(dur, (upStart ?: upFrom) + if (autoCredits) 5_000 else 15_000)
    val upLeft = ((upAt - pos + 999) / 1000).coerceAtLeast(0)
    // Preload: 10 s before the credits (or the end), the next episode's best source (the same ranking, checked like any)
    // is loaded on a second player, handed to the next screen like a card's (Handoff): it starts with no loading. A
    // torrent is only resolved, never loaded (its pieces would compete with what plays). A cancel or a seek back lets it go.
    val wantPre = next != null && started && dur > 120_000 && pos in (upFrom - 10_000) until dur && !upNextHidden && nextOn && type != "tv"
    LaunchedEffect(wantPre) {
        val nid = next?.str("id")?.takeIf { wantPre } ?: return@LaunchedEffect
        try {
            val t0 = System.currentTimeMillis()
            val got = java.util.Collections.synchronizedList(mutableListOf<J>())
            withTimeoutOrNull(8000) {
                Addons.all(st.addons, "stream", type, nid) { a, res ->
                    val o = st.addons.indexOf(a)
                    res?.objs("streams")?.filter(::playable)?.forEachIndexed { i, s -> got += s.with("_addon" to a.transportUrl, "_addonName" to a.name, "_o" to o, "_i" to i) }
                }
            }
            val ranked = Store.rankStreams(got.toList().sortedWith(compareBy({ it.int("_o") ?: 0 }, { it.int("_i") ?: 0 })), streamNow?.obj("behaviorHints")?.str("bingeGroup"))
            val s = ranked.take(4).firstOrNull { it.str("ytId") == null && preflight(it) } ?: return@LaunchedEffect
            // Its Hebrew from its own English track, read and translated before it starts (a debrid / HTTP link only).
            if (s.str("infoHash") == null && !isAnimeIL(s)) streamUrl(s).let { (u, h) -> Store.warmTranslation(type, nid, meta?.str("name"), u, h) }
            val p = if (s.str("infoHash") != null) null else Players.create(ctx).apply {
                val (u, h) = streamUrl(s)
                volume = 0f; playWhenReady = false
                setMediaSource(Players.source(ctx, u, h)); prepare()
            }
            pre[0] = s.with("_for" to nid) to p
            Log.i(PlayerLog.TAG, "next episode preloaded in ${System.currentTimeMillis() - t0} ms: ${streamName(s)}${if (p == null) " (torrent: resolved only)" else ""}")
            awaitCancellation()
        } finally { pre[0]?.second?.release(); pre[0] = null }
    }
    LaunchedEffect(upNext && pos >= upAt) { if (upNext && pos >= upAt) { saveNow(player, meta, videoId, given, streamNow, nextNow, finished = true); goNext() } }

    // ---- controls
    var controls by remember { mutableStateOf(true) }
    var menu by remember { mutableStateOf<String?>(null) } // "episodes" / "about" (the side panel) or a picker; never open on arrival
    BackHandler(menu == "episodes" || menu == "about") { menu = null }
    var lastInput by remember { mutableLongStateOf(System.currentTimeMillis()) }
    // Phone, carried into PlayerActivity (BobTV ground() first, buildUi later): its first frames are the picture alone, which
    // Android waits for before it turns the screen; the controls and the subtitle view come once the turn is done (traced:
    // composing and drawing them first cost a cold start ~250 ms of that wait).
    var dressed by remember { mutableStateOf(carried == null) }
    if (!dressed) LaunchedEffect(Unit) { repeat(3) { withFrameNanos {} }; delay(350); dressed = true; lastInput = System.currentTimeMillis() }
    val bump = { controls = true; lastInput = System.currentTimeMillis() }
    LaunchedEffect(lastInput, playing, menu) {
        if (!playing || menu != null) return@LaunchedEffect
        delay(3000); controls = false
    }
    val root = remember { FocusRequester() }
    val playBtn = remember { FocusRequester() }
    LaunchedEffect(controls) { runCatching { if (controls && tv) playBtn.requestFocus() else root.requestFocus() } }
    // Phone: the bars a swipe or a menu brought back go again once the controls hide or the menu closes.
    LaunchedEffect(controls, menu) { if (!tv && (!controls || menu == null)) ctx.findActivity()?.let { com.kolnoa.app.PlayerActivity.hideBars(it) } }
    // OLED (phone): controls left on a paused picture dim after 10 s and drift a few pixels every 20 s (any touch resets).
    var dim by remember { mutableStateOf(false) }
    var drift by remember { mutableIntStateOf(0) }
    LaunchedEffect(playing, lastInput, controls, menu) {
        dim = false; drift = 0
        if (tv || playing || !controls) return@LaunchedEffect
        delay(10_000); dim = true
        while (true) { delay(20_000); drift++ }
    }
    val oled = Modifier.graphicsLayer {
        if (!dim) return@graphicsLayer
        alpha = 0.35f
        val (x, y) = DRIFT[drift % DRIFT.size]
        translationX = x * density; translationY = y * density
    }
    val swipe = remember { SwipeLevel() }
    val seekBy = { d: Long -> player.seekTo((player.currentPosition + d).coerceIn(0, if (player.duration > 0) player.duration - 1000 else Long.MAX_VALUE)); bump() }
    val toggle = { if (player.isPlaying) player.pause() else player.play(); bump() }
    // Phone: the picture only ever shows in landscape. Until it is there (turning, loading, a source switch) and again on
    // Back, the title's backdrop fills the screen with a small spinner; the video crosses in over it in 200 ms.
    val landscape = LocalConfiguration.current.orientation == Configuration.ORIENTATION_LANDSCAPE
    val landNow by rememberUpdatedState(landscape)
    var closing by remember { mutableStateOf(false) }
    var ready by remember { mutableStateOf(false) }
    // The video's surface exists only once the screen is landscape (no frame can be shown upright, even while Android
    // is still turning the screen); its own first frame then lifts the backdrop.
    val surfaceOn = tv || (landscape && !closing)
    LaunchedEffect(surfaceOn) { if (!surfaceOn && carried == null) frameHere = false }
    LaunchedEffect(surfaceOn && frameHere && started) {
        if (!(surfaceOn && frameHere && started)) { ready = false; return@LaunchedEffect }
        delay(150) // (the turn has settled)
        ready = true; player.volume = 1f
    }
    LaunchedEffect(ready) { if (ready) keep = false }
    val cover = !tv && ((!ready && !keep) || closing)
    // The card flew in and stays over this screen until the screen has turned: then its backdrop is on screen here (the
    // card can go), or its video, which takes the card away on its first frame here (or after a second at the latest).
    if (back != null) LaunchedEffect(landscape) {
        if (!landscape) return@LaunchedEffect
        if (flown) delay(1000) else repeat(2) { withFrameNanos {} }
        if (ctx.findActivity()?.isFinishing != true) Preview.req = null // (Back already opened the card again)
    }
    fun exit() {
        if (tv) return leavePlayer(nav, tv)
        if (closing) return
        // Phone (PlayerActivity, BobTV): this screen simply goes, in one cut; the page under it never turned. The card
        // comes back with this very player, still playing (muted, like a card), no reload.
        (nav.context.findActivity() as? com.kolnoa.app.PlayerActivity)?.let { act ->
            val s = streamNow
            if (back != null && s != null && loadedKey == streamKey(s) && player.playbackState != Player.STATE_IDLE && !debridClip(s, player.duration)) {
                player.volume = 0f
                Handoff.giveBack(Handoff.Given(player, "$type/$id/$videoId", streamKey(s), true, stream = s))
                handedBack = true
            }
            back?.let { Preview.open(it, null) }
            act.finish()
            return
        }
        closing = true; player.volume = 0f
        scope.launch {
            withFrameNanos {}; withFrameNanos {} // the backdrop is drawn before the screen turns
            nav.context.findActivity()?.let { turnNow(it, false) }
            withTimeoutOrNull(1500) { snapshotFlow { landNow }.first { !it } }
            // The card first, over this backdrop; this screen goes once the card has drawn (a slow card keeps the backdrop).
            back?.let { Preview.open(it, null); repeat(3) { withFrameNanos {} } }
            nav.popBackStack()
        }
    }
    BackHandler {
        when {
            menu != null -> menu = null
            tv && controls && playing -> controls = false
            else -> exit()
        }
    }

    Box(
        Modifier.fillMaxSize().background(Color.Black)
            .focusRequester(root).focusable()
            .onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (e.nativeKeyEvent.keyCode) {
                    AKey.KEYCODE_MEDIA_PLAY_PAUSE, AKey.KEYCODE_MEDIA_PLAY, AKey.KEYCODE_MEDIA_PAUSE -> { toggle(); true }
                    AKey.KEYCODE_MEDIA_FAST_FORWARD -> { seekBy(30_000); true }
                    AKey.KEYCODE_MEDIA_REWIND -> { seekBy(-30_000); true }
                    AKey.KEYCODE_DPAD_LEFT -> if (!controls) { seekBy(-10_000); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_RIGHT -> if (!controls) { seekBy(10_000); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_CENTER, AKey.KEYCODE_ENTER, AKey.KEYCODE_DPAD_UP, AKey.KEYCODE_DPAD_DOWN -> if (!controls) { bump(); true } else { bump(); false }
                    AKey.KEYCODE_BACK, AKey.KEYCODE_ESCAPE -> false // Back must not re-show the controls it is about to hide
                    else -> { bump(); false }
                }
            }
            .pointerInput(Unit) {
                detectTapGestures(
                    // A tap shows / hides the controls; with the side panel open, a tap beside it closes it.
                    onTap = { if (menu == "episodes" || menu == "about") menu = null else if (menu == null) { controls = !controls; lastInput = System.currentTimeMillis() } },
                    onDoubleTap = { o -> val w = size.width; if (o.x < w / 3) seekBy(-10_000) else if (o.x > w * 2 / 3) seekBy(10_000) else toggle() },
                )
            }
            .swipeLevels(ctx, swipe, !tv),
    ) {
        if (carried != null) CarriedVideo(player, carried, { Preview.req = null }, Modifier.fillMaxSize(), show = surfaceOn, kept = { handedBack })
        if (!dressed) return@Box
        VideoSurface(player, Modifier.fillMaxSize(), (st.settings.num("subtitlesSize") ?: 100.0).toFloat() / 100f, raised = controls, ownSubs = !refHidden, show = surfaceOn, video = carried == null)
        ExtSubtitles(player, cues, (st.settings.num("subtitlesSize") ?: 100.0).toFloat() / 100f, raised = controls, Modifier.fillMaxSize())
        SwipeLevelBar(swipe)

        // Until the first frame: the title's own art, a calm progress line and what is happening, not a bare spinner.
        // When the picture comes it leaves through black (art -> black -> video), not with a hard cut.
        val calm = calmMotion()
        val leave by animateFloatAsState(if (started) 1f else 0f, if (started) tween(if (calm) 360 else 620, easing = LinearEasing) else tween(0), label = "heroLeave")
        if (!tv) {
            val coverA by animateFloatAsState(if (cover) 1f else 0f, if (cover) tween(0) else tween(200, easing = LinearEasing), label = "cover")
            val none = list?.isEmpty() == true
            // (full at once when asked for: the animated value is a frame late, and the surface is already hidden then)
            if ((cover || coverA > 0f) && (!exhausted || closing)) PlayerBackdrop(meta, Modifier.fillMaxSize().graphicsLayer { alpha = if (cover) 1f else coverA }, spinner = !none) {
                if (none && !closing) Column(Modifier.align(Alignment.Center).clip(RoundedCornerShape(16.dp)).background(K.glass).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("No sources found", color = K.text, fontSize = 19.sp, fontWeight = FontWeight.SemiBold)
                    Text("None of your addons has a stream for this title.", color = K.muted, fontSize = 14.sp)
                }
            } else if (buffering && !exhausted) Spinner(Modifier.align(Alignment.Center), 52.dp)
        } else if (!exhausted && leave < 1f) Box(Modifier.fillMaxSize().graphicsLayer { alpha = (2 - leave * 2).coerceIn(0f, 1f) }) {
            meta?.let { large(backdropOf(it)) }?.let { FadeImage(it, null, Modifier.fillMaxSize().graphicsLayer { alpha = 0.6f }) }
            Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to Color(0xB30A0B0E), 0.7f to Color.Transparent)))
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.3f to Color.Transparent, 1f to Color(0xE60A0B0E))))
            Column(Modifier.align(Alignment.BottomStart).padding(start = if (tv) 56.dp else 28.dp, bottom = if (tv) 132.dp else 112.dp).widthIn(max = 520.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                meta?.let { TitleLogo(it, if (tv) 96.dp else 72.dp, size = if (tv) 40 else 28) }
                video?.let { Text("${episodeLabel(it)}  ${it.str("title") ?: it.str("name") ?: ""}", color = K.text, fontSize = 17.sp, fontWeight = FontWeight.Medium) }
                if (list?.isEmpty() == true) {
                    Text("No sources found", Modifier.padding(top = 6.dp), color = K.text, fontSize = 19.sp, fontWeight = FontWeight.SemiBold)
                    Text("None of your addons has a stream for this title.", color = K.muted, fontSize = 14.sp)
                    return@Column
                }
                LinearProgressIndicator(Modifier.padding(top = 6.dp).width(200.dp).height(3.dp).clip(CircleShape), color = K.text, trackColor = K.fill2, gapSize = 0.dp)
                Text(if (list == null) "Finding the fastest source…" else "Starting…", color = K.muted, fontSize = 14.sp)
            }
            if (leave > 0f) Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = (leave * 2).coerceIn(0f, 1f))))
        }
        else if (buffering && !exhausted) Spinner(Modifier.align(Alignment.Center), 52.dp)
        if (exhausted) Notice("No source would play", "Every source was tried. Pick one by hand, or try again.", Modifier.align(Alignment.Center)) {
            KButton("Try again", { pick(0, false) }, primary = true)
            KButton("Sources", { menu = "source" })
        }
        syncNote?.let { n ->
            Text(n, Modifier.align(Alignment.TopCenter).padding(top = if (tv) 88.dp else 72.dp).clip(CircleShape).background(K.glass)
                .padding(horizontal = 18.dp, vertical = 9.dp), color = K.text, fontSize = 14.sp, fontWeight = FontWeight.Medium)
        }
        // Small corner note while a source is being tried.
        if (stream != null && !started && !exhausted && !closing) Column(
            Modifier.align(Alignment.TopEnd).padding(if (tv) 40.dp else 20.dp).clip(RoundedCornerShape(16.dp)).background(K.glass).padding(horizontal = 16.dp, vertical = 11.dp).widthIn(max = 320.dp),
        ) {
            Text("Source ${idx + 1} of ${list?.size ?: 1} · ${streamName(stream)}", color = K.text, fontSize = 13.sp, lineHeight = 17.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (untried().isNotEmpty()) Text(if (left > 0) "Trying the next one in ${left}s" else "Switching…", color = K.muted, fontSize = 12.sp)
        }

        AnimatedVisibility(controls && !cover, Modifier.fillMaxSize(), enter = fadeIn(tween(160)), exit = fadeOut(tween(220))) {
            Box(Modifier.fillMaxSize().then(oled)) {
                Row(
                    Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color(0xB30A0B0E), Color.Transparent))).padding(start = if (tv) 40.dp else 12.dp, end = 40.dp, top = if (tv) 26.dp else 14.dp, bottom = 40.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (!tv) IconBtn(Icons.AutoMirrored.Rounded.ArrowBack, "Back", { exit() })
                    Text(title, color = K.text, fontSize = 19.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Column(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xD90A0B0E))))
                        .animateEnterExit(enter = slideInVertically(Motion.slow()) { it / 8 }, exit = ExitTransition.None)
                        .padding(start = if (tv) 40.dp else 20.dp, end = if (tv) 40.dp else 20.dp, top = 44.dp, bottom = if (tv) 26.dp else 14.dp),
                ) {
                    SeekRow(pos, dur) { player.seekTo(it); bump() }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        IconBtn(if (playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (playing) "Pause" else "Play", toggle, Modifier.focusRequester(playBtn))
                        IconBtn(Icons.Rounded.Replay10, "Back 10 seconds", { seekBy(-10_000) })
                        IconBtn(Icons.Rounded.Forward10, "Forward 10 seconds", { seekBy(10_000) })
                        if (next != null) IconBtn(Icons.Rounded.SkipNext, "Next episode", { saveNow(player, meta, videoId, given, stream, next); goNext() })
                        if (videos.size > 1) IconBtn(Icons.AutoMirrored.Rounded.List, "Episodes", { menu = "episodes" })
                        Spacer(Modifier.weight(1f))
                        if (list?.isEmpty() != true) KButton("Source ${idx + 1}/${list?.size ?: 1}", { menu = "source" })
                        IconBtn(Icons.Rounded.Subtitles, "Subtitles", { menu = "subs" })
                        IconBtn(Icons.Rounded.Audiotrack, "Audio", { menu = "audio" })
                        KButton(pictureName(), { nextPicture(); bump() }, icon = Icons.Rounded.AspectRatio)
                        IconBtn(Icons.Rounded.Tune, "Picture and speed", { menu = "picture" })
                    }
                }
            }
        }
        AnimatedVisibility(menu == "episodes" || menu == "about", Modifier.align(Alignment.CenterEnd), enter = fadeIn(tween(140)) + slideInHorizontally(Motion.slow()) { it / 4 }, exit = fadeOut(tween(130)) + slideOutHorizontally(tween(130)) { it / 10 }) {
            SidePanel(if (videos.size > 1) "episodes" else "about", meta, videos, videoId, Modifier, { menu = null }) { v ->
                saveNow(player, meta, videoId, given, stream, next)
                nav.navigate(Routes.player(type, id, v.str("id")!!)) { popUpTo(nav.currentBackStackEntry!!.destination.id) { inclusive = true } }
            }
        }
        val corner = Modifier.align(Alignment.BottomEnd).padding(end = if (tv) 40.dp else 24.dp, bottom = if (controls) (if (tv) 130.dp else 110.dp) else if (tv) 40.dp else 24.dp).then(oled)
        val skipped = autoSkipped
        // OLED (phone, 1.4.6): nothing static stays on the picture. A corner button (Skip intro, Next, Up next) gets 3 s
        // once the controls are hidden, then goes with them; a tap brings both back.
        val cornerKey = when { skipped != null -> "a"; skipNow != null -> "s${skipNow.num("start")}"; upNext -> "u"; else -> "n" }
        var cornerOn by remember(cornerKey) { mutableStateOf(true) }
        LaunchedEffect(cornerKey, controls) { cornerOn = true; if (!tv && !controls) { delay(3000); cornerOn = false } }
        if (!tv && !controls && !cornerOn) Unit
        else if (skipped != null && !cover) {
            val f = remember { FocusRequester() }
            LaunchedEffect(skipped) { if (tv && !controls) runCatching { f.requestFocus() } }
            Row(corner.clip(RoundedCornerShape(16.dp)).background(K.glass).padding(start = 18.dp, end = 8.dp, top = 6.dp, bottom = 6.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(if (skipped.str("kind") == "recap") "Recap skipped" else "Intro skipped", color = K.text, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                KButton("Back", { autoSkipped = null; player.seekTo(((skipped.num("start") ?: 0.0) * 1000).toLong()) }, Modifier.focusRequester(f), Icons.Rounded.Replay)
            }
        } else if (skipNow != null && !cover) {
            val f = remember { FocusRequester() }
            LaunchedEffect(skipNow, controls) { if (tv && !controls) runCatching { f.requestFocus() } }
            KButton(skipLabel(skipNow.str("kind") ?: ""), { skipUsed = skipNow; player.seekTo(((skipNow.num("end") ?: 0.0) * 1000).toLong().coerceAtMost(maxOf(0, player.duration - 500))) }, corner.focusRequester(f), Icons.Rounded.SkipNext, primary = true)
        } else if (upNext && next != null && !cover && !autoCredits) UpNextCard(meta, next, upLeft, ((pos - (upStart ?: upFrom)).toFloat() / (upAt - (upStart ?: upFrom)).coerceAtLeast(1)).coerceIn(0f, 1f), corner,
            { saveNow(player, meta, videoId, given, stream, next, finished = true); goNext() }, { upNextHidden = true })
        else if (dur > 0 && next != null && dur - pos in 1..45_000 && !controls && !upNext) KButton("Next: ${episodeLabel(next)}", { saveNow(player, meta, videoId, given, stream, next); goNext() }, corner, Icons.Rounded.SkipNext, primary = true)
    }

    if (autoCredits && next != null) {
        val f = remember { FocusRequester() }
        val showing = upNext && !cover
        LaunchedEffect(showing) { if (showing && tv) runCatching { f.requestFocus() } }
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.BottomCenter) {
            AnimatedVisibility(showing, enter = slideInVertically { it } + fadeIn(), exit = slideOutVertically { it } + fadeOut()) {
                NextCountdown(upLeft, ((pos - (upStart ?: upFrom)).toFloat() / (upAt - (upStart ?: upFrom)).coerceAtLeast(1)).coerceIn(0f, 1f),
                    Modifier.padding(bottom = if (tv) 40.dp else 24.dp).focusRequester(f)) { upNextHidden = true; Log.i(PlayerLog.TAG, "auto skip credits cancelled") }
            }
        }
    }

    when (menu) {
        "source" -> PickerDialog("Source", listOf(null to (list ?: emptyList()).mapIndexed { i, s ->
            TrackChoice(streamName(s), streamDetail(s), i == idx) { if (i != idx) pick(i, false) }
        })) { menu = null }
        "subs" -> PickerDialog("Subtitles", buildList {
            if (ail) add(null to listOf(TrackChoice("Hebrew subtitles are in the video (AnimeIL)", "", false) {}))
            subError?.let { add(it to listOf(TrackChoice("Try again", "", false) { subError = null; videoFailed = false; (machineHebrew() ?: machineHebrew(true))?.let { m -> subSel = m }; subRetry++ })) }
            add(null to listOf(TrackChoice("Off", "", false) { subSel = null; disableText(player) }))
            add("In the video" to trackChoices(player, C.TRACK_TYPE_TEXT).map { c -> c.copy(selected = c.selected && subSel == null) { subSel = null; c.apply() } })
            subs.groupBy { langName(it.lang) }.toSortedMap(compareBy({ l -> if (st.settings.str("subtitlesLanguage")?.let { langName(it) } == l) 0 else 1 }, { it })).forEach { (lang, l) ->
                add(lang to l.map { s -> TrackChoice(if (s.origin == AUTO_HE) autoBy ?: s.origin else s.origin, lang, s == subSel) { subSel = s } })
            }
        }) { menu = null }
        "audio" -> PickerDialog("Audio", listOf(null to trackChoices(player, C.TRACK_TYPE_AUDIO))) { menu = null }
        "picture" -> PickerDialog("Picture and speed", listOf("Picture" to pictureChoices(), "Speed" to speedChoices(player))) { menu = null }
    }
}

/** Auto skip credits: "Next episode in N s" with a filling bar at the bottom; tapping it (OK on TV) cancels. */
@Composable
private fun NextCountdown(left: Long, progress: Float, modifier: Modifier, onCancel: () -> Unit) {
    val tv = LocalTv.current
    var focused by remember { mutableStateOf(false) }
    Column(modifier.width(if (tv) 420.dp else 320.dp).clip(RoundedCornerShape(16.dp)).background(K.bg.copy(alpha = 0.92f))
        .onFocusChanged { focused = it.isFocused }.clickable(onClick = onCancel)
        .then(if (focused) Modifier.border(2.dp, K.text, RoundedCornerShape(16.dp)) else Modifier).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Next episode in $left s", color = K.text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        Progress(progress, Modifier.fillMaxWidth())
        Text(if (tv) "Press OK to keep watching" else "Tap to keep watching", color = K.muted, fontSize = 12.sp)
    }
}

/** BobTV's Up next card: the next episode's still and name, "Playing in N s" with a filling line, Play now / Hide. */
@Composable
private fun UpNextCard(meta: J?, next: J, left: Long, progress: Float, modifier: Modifier, onPlay: () -> Unit, onHide: () -> Unit) {
    val tv = LocalTv.current
    val f = remember { FocusRequester() }
    LaunchedEffect(Unit) { if (tv) runCatching { f.requestFocus() } }
    Row(modifier.width(if (tv) 560.dp else 440.dp).clip(RoundedCornerShape(16.dp)).background(K.bg.copy(alpha = 0.92f)).padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.width(if (tv) 200.dp else 150.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(10.dp)).background(K.surface2)) { meta?.let { Still(next, it) } }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Text("Up next · ${episodeLabel(next)}", color = K.muted, fontSize = 13.sp, fontWeight = FontWeight.Medium)
            Text(next.str("title") ?: next.str("name") ?: "", color = K.text, fontSize = 16.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("Playing in $left s", color = K.soft, fontSize = 13.sp)
            Progress(progress, Modifier.fillMaxWidth())
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                KButton("Play now", onPlay, Modifier.focusRequester(f), Icons.Rounded.PlayArrow, primary = true)
                KButton("Hide", onHide)
            }
        }
    }
}

/** A panel at the side of the video: the season's episodes (the one playing marked), or a movie's story. */
@Composable
private fun SidePanel(kind: String, meta: J?, videos: List<J>, videoId: String, modifier: Modifier, onClose: () -> Unit, onPick: (J) -> Unit) {
    val m = meta ?: return
    val cur = videos.firstOrNull { it.str("id") == videoId }
    val seasons = videos.map { it.int("season") ?: 0 }.distinct().sortedWith(compareBy({ it == 0 }, { it }))
    var season by remember { mutableIntStateOf(cur?.int("season") ?: seasons.firstOrNull { it != 0 } ?: 0) }
    val eps = videos.filter { (it.int("season") ?: 0) == season }
    val watched = Store.s.library[m.str("id")]?.obj("state")?.strs("watched")?.toSet() ?: emptySet()
    val first = remember { FocusRequester() }
    LaunchedEffect(season) { kotlinx.coroutines.delay(60); runCatching { first.requestFocus() } }
    Column(
        modifier.fillMaxHeight().width(470.dp).background(Brush.horizontalGradient(0f to Color.Transparent, 0.14f to K.bg.copy(alpha = 0.9f), 1f to K.bg.copy(alpha = 0.98f))).onTap {}.padding(start = 64.dp, end = 18.dp, top = 26.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(if (kind == "episodes") m.str("name") ?: "" else "About", Modifier.padding(start = 10.dp), color = K.text, fontSize = 21.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (kind == "episodes") {
            if (seasons.size > 1) LazyRow(state = rememberLazyListState((seasons.indexOf(season) - 1).coerceAtLeast(0)), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                items(seasons) { x -> Chip(if (x == 0) "Specials" else "Season $x", x == season, { season = x }) }
            }
            val start = eps.indexOfFirst { it.str("id") == videoId }.coerceAtLeast(0)
            LazyColumn(state = rememberLazyListState((start - 1).coerceAtLeast(0)), verticalArrangement = Arrangement.spacedBy(2.dp), contentPadding = PaddingValues(bottom = 26.dp)) {
                items(eps, key = { it.str("id") ?: it.hashCode().toString() }) { v ->
                    val on = v.str("id") == videoId
                    Line({ if (on) onClose() else onPick(v) }, if (v == eps[start]) Modifier.focusRequester(first) else Modifier, on = on, pad = PaddingValues(10.dp)) { fg, dim ->
                        Box(Modifier.width(128.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(9.dp)).background(K.surface2)) {
                            Still(v, m)
                            if (on) Text("Playing", Modifier.align(Alignment.BottomStart).padding(6.dp).clip(CircleShape).background(K.text).padding(horizontal = 8.dp, vertical = 1.dp), color = K.ink, fontSize = 11.sp, lineHeight = 15.sp, fontWeight = FontWeight.SemiBold)
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text("${v.int("episode") ?: v.int("number") ?: ""}. ${v.str("title") ?: v.str("name") ?: ""}", color = fg, fontSize = 15.sp, lineHeight = 19.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            (v.str("overview") ?: v.str("description"))?.let { Text(it, color = dim, fontSize = 12.sp, lineHeight = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                        }
                        if (v.str("id") in watched) Icon(Icons.Rounded.Check, "Watched", Modifier.size(18.dp), tint = dim)
                    }
                }
            }
        } else {
            m.str("description")?.let { Text(it, Modifier.padding(start = 10.dp), color = K.soft, fontSize = 15.sp, lineHeight = 22.sp) }
            val cast = m.strs("cast").map(::unescapeHtml)
            if (cast.isNotEmpty()) Text("Starring " + cast.take(6).joinToString(", "), Modifier.padding(start = 10.dp), color = K.dim, fontSize = 13.sp, lineHeight = 18.sp)
            KButton("Back to the movie", onClose, Modifier.padding(start = 10.dp, top = 6.dp).focusRequester(first), Icons.Rounded.PlayArrow, primary = true)
        }
    }
}

private fun saveNow(player: Player, meta: J?, videoId: String, given: J?, stream: J?, next: J?, finished: Boolean = false) {
    val m = meta ?: return
    if (m.str("type") == "tv" || (m.str("id") ?: "").startsWith("iptv:")) return
    val d = player.duration
    val t = player.currentPosition
    if (d <= 0 || debridClip(stream ?: given, d) || (t < 5000 && !finished)) return
    val clean = stream?.let { JsonObject(it.filterKeys { k -> k != "_o" && k != "_i" }) }
    if (finished || t.toDouble() / d > 0.9) Store.finishVideo(m, videoId, next?.str("id"))
    else Store.saveProgress(m, videoId, t / 1000.0, d / 1000.0, clean ?: given)
}

/** Position bar with times; dragging previews, release seeks. */
@Composable
fun SeekRow(pos: Long, dur: Long, onSeek: (Long) -> Unit) {
    var scrub by remember { mutableStateOf<Float?>(null) }
    if (dur <= 0) return
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(fmtTime((scrub?.toDouble() ?: pos / 1000.0)), color = if (scrub != null) K.text else K.soft, fontSize = 13.sp)
        SeekBar(scrub ?: (pos / 1000f), (dur / 1000f).coerceAtLeast(1f), { scrub = it }, { scrub?.let { onSeek((it * 1000).toLong()) }; scrub = null }, Modifier.weight(1f))
        Text(fmtTime(dur / 1000.0), color = K.soft, fontSize = 13.sp)
    }
}
