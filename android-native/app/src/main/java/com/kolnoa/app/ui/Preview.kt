package com.kolnoa.app.ui

import android.util.Log
import android.content.res.Configuration
import android.view.TextureView
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.zIndex
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.media3.common.VideoSize
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.exoplayer.ExoPlayer
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.screens.*
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The preview card a poster opens: it grows out of the poster like an app folder; on top the title itself plays (muted,
 * from the resume point), over its backdrop until the first frame, fading into the synopsis, genres and cast below.
 * Watch hands the card's player, already playing, to the full-screen player: nothing loads again. (No YouTube trailer
 * here: in a WebView it often never plays and its black page covered the backdrop.)
 */
object Preview {
    data class Req(val meta: J, val from: Rect?)
    var req by mutableStateOf<Req?>(null)
    fun open(meta: J, from: Rect?) { req = Req(meta, from) }
    /** Phone: the title Watch left from; Back in the player brings this card back. */
    var back: J? = null
    var warmView = false

    /** Resting on a poster for a few seconds: details and sources are asked for (cached by Addons) and the first source
     *  warmed up in the engine, so the card and the player open on something already loading. */
    private val warmed = HashSet<String>()
    fun prefetch(addons: List<Addon>, m: J) {
        val type = m.str("type") ?: return
        val id = m.str("id") ?: return
        if (id.startsWith("iptv:") || !warmed.add(id)) return
        Store.scope.launch {
            val meta = runCatching { Addons.meta(addons, type, id) }.getOrNull() ?: run { warmed.remove(id); return@launch }
            val video = videoOf(meta, Store.s.library[id]) ?: return@launch
            var done = false
            Addons.all(addons, "stream", type, video) { addon, res ->
                val s = res?.objs("streams")?.firstOrNull { streamPlayable(it) } ?: return@all
                if (done) return@all
                done = true
                if (!isDebrid(s.with("_addonName" to addon.name))) engineCheck(s).await()
            }
        }
    }
}

/** Home: the titles on screen get their sources ready in the background — addon streams (cached 10 min by Addons), the
 *  automatic pick (server/rank.js, RD scoring), the engine's check of that pick (debrid link resolved, error clip caught,
 *  first bytes in; held by engineCheck) — so the card and Watch start at once. Bounded: only tiles on screen, two at a
 *  time, a tile scrolled away is dropped, each title once per 10 minutes. Streams only: no subtitle addon is asked. */
object HomeWarm {
    private val jobs = HashMap<String, kotlinx.coroutines.Job>()
    private val done = HashMap<String, Long>()
    private val gate = kotlinx.coroutines.sync.Semaphore(2)
    private const val TTL = 10 * 60_000L
    fun start() { done.clear() }
    fun see(type: String?, id: String?, video: String? = null) {
        if (type == null || id == null || id.startsWith("iptv:") || type == "tv" || type == "channel") return
        val now = System.currentTimeMillis()
        if ((done[id]?.let { now - it < TTL } == true) || jobs[id]?.isActive == true) return
        jobs[id] = Store.scope.launch {
            delay(700) // (flung past: never starts)
            gate.acquire()
            try { runCatching { warm(type, id, video) }; done[id] = System.currentTimeMillis() } finally { gate.release() }
        }
    }
    fun gone(id: String?) { jobs.remove(id ?: return)?.cancel() }
    private suspend fun warm(type: String, id: String, video: String?) {
        val addons = Store.s.addons
        val v = video ?: videoOf(Addons.meta(addons, type, id), Store.s.library[id]) ?: return
        val got = mutableListOf<J>()
        Addons.all(addons, "stream", type, v) { a, res ->
            val o = addons.indexOf(a)
            res?.objs("streams")?.filter(::streamPlayable)?.forEachIndexed { i, s -> got += s.with("_addon" to a.transportUrl, "_addonName" to a.name, "_o" to o, "_i" to i) }
        }
        val pick = Store.rankStreams(got.sortedWith(compareBy({ it.int("_o") ?: 0 }, { it.int("_i") ?: 0 })), null).firstOrNull() ?: return
        if (pick.str("url") != null) { if (engineCheck(pick).await() == null) dropSlowCheck(pick) } // (a torrent pick is not started for a tile that may never be opened)
        Log.i(PlayerLog.TAG, "home warm $id: ${got.size} streams, pick ${pick.str("_addonName")}")
    }
}

/** While this tile is composed (on screen, or about to be), its title is warmed by [HomeWarm]. */
@Composable
fun WarmShown(type: String?, id: String?, video: String? = null) {
    DisposableEffect(id, video) { HomeWarm.see(type, id, video); onDispose { HomeWarm.gone(id) } }
}

/** The card's player, passed to PlayerScreen for the same title, episode and stream. */
object Handoff {
    class Given(val player: ExoPlayer, val key: String, val streamKey: String, val hasFrame: Boolean, val flown: Boolean = false,
                /** The card's picture (flown): the player screen moves its SurfaceTexture over, like BobTV's Carried. */
                val texture: android.view.TextureView? = null,
                /** Handed back (phone, Back in PlayerActivity): the source it plays, which the card keeps showing. */
                val stream: J? = null)
    private var given: Given? = null
    fun give(g: Given) { given?.player?.release(); given = g }
    /** The next player screen takes it, or it is let go: never left playing muted in the background. */
    fun take(key: String): Given? { val g = given; given = null; if (g != null && g.key != key) { g.player.release(); return null }; return g }

    /** Back from the phone's player: the card that opens again goes on with that very player (BobTV hands it the other way
     *  only; here the card is where Back lands). Not taken within 10 s, it is let go. */
    private var back: Given? = null
    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    private val lost = Runnable { back?.player?.release(); back = null }
    fun giveBack(g: Given) { back?.player?.release(); back = g; main.removeCallbacks(lost); main.postDelayed(lost, 10_000) }
    fun takeBack(key: String): Given? { main.removeCallbacks(lost); val g = back; back = null; if (g != null && g.key != key) { g.player.release(); return null }; return g }
}

private fun seriesOf(meta: J) = sortVideos(meta.objs("videos")).let { v -> v.isNotEmpty() && !(v.size == 1 && v[0].str("id") == meta.str("id")) }
/** What Watch plays: the movie, or the episode being watched / up next, else the first unwatched one out. */
fun videoOf(meta: J, item: J?): String? {
    val videos = sortVideos(meta.objs("videos"))
    if (!seriesOf(meta)) return meta.obj("behaviorHints")?.str("defaultVideoId") ?: if (videos.size == 1) videos[0].str("id") else meta.str("id")
    val state = item?.obj("state")
    val watched = state?.strs("watched")?.toSet() ?: emptySet()
    return (videos.firstOrNull { it.str("id") == state?.str("video_id") && it.str("id") !in watched }
        ?: videos.firstOrNull { (it.int("season") ?: 0) != 0 && it.str("id") !in watched && released(it) } ?: videos.firstOrNull())?.str("id")
}
/** The portal on Watch: quick to leave the card, long soft landing on the full screen (iOS-sheet-like curve). */
private val PORTAL = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
const val PORTAL_MS = 520
/** Phone Watch, like BobTV: the card's playing picture grows and turns a quarter until it fills the upright screen
 *  sideways, then the screen flips to landscape in one cut (BobTV TrailerBox.fly: its curve, a bit quicker). */
private val FLY = CubicBezierEasing(0.5f, 0f, 0.1f, 1f)
private const val FLY_MS = 520 // BobTV's own flight

// After a decoder failure, try a conventional HD stream from that same addon before more 4K / HEVC variants.
private val hd = Regex("""\b(1080p|720p|[xh][. ]?264|avc)\b""", RegexOption.IGNORE_CASE)
private val demanding = Regex("""\b(2160p|4k|[xh][. ]?265|hevc|av1|dv|hdr\d*|10bit)\b""", RegexOption.IGNORE_CASE)
private fun preferHd(streams: List<J>, failed: Int): List<J> {
    val addon = streams[failed].str("_addon")
    val rest = streams.drop(failed + 1)
    val count = rest.takeWhile { it.str("_addon") == addon }.size
    val alternatives = rest.take(count).sortedByDescending {
        val label = streamName(it) + " " + streamDetail(it)
        hd.containsMatchIn(label) && !demanding.containsMatchIn(label)
    }
    return streams.take(failed + 1) + alternatives + rest.drop(count)
}

@Composable
fun PreviewCard(nav: NavHostController) {
    val req = Preview.req ?: return
    key(req) { Card(nav, req) }
}

@androidx.annotation.OptIn(UnstableApi::class)
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun Card(nav: NavHostController, req: Preview.Req) {
    val ctx = LocalContext.current
    val tv = LocalTv.current
    val st by Store.state.collectAsStateWithLifecycle()
    val type = req.meta.str("type") ?: "movie"
    val id = req.meta.str("id")!!
    var meta by remember { mutableStateOf(req.meta) }
    var full by remember { mutableStateOf(false) }
    // A catalog entry may have no episode list yet: sources are asked for (and Watch goes) only once the details are in.
    var metaReady by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { runCatching { Addons.meta(st.addons, type, id) }.getOrNull()?.let { meta = it }; metaReady = true }
    val item = st.library[id]
    // The backdrop in memory from the start (the card's own image goes once its video plays): Watch on a phone shows it
    // full screen at once (PlayerBackdrop).
    val art = large(backdropOf(meta)) ?: meta.str("poster")
    LaunchedEffect(art) { if (!tv && art != null) coil3.SingletonImageLoader.get(ctx).enqueue(coil3.request.ImageRequest.Builder(ctx).data(art).size(1280, 720).build()) }
    val videoId = remember(meta) { videoOf(meta, item) }
    val video = sortVideos(meta.objs("videos")).firstOrNull { it.str("id") == videoId }.takeIf { seriesOf(meta) }
    val state = item?.obj("state")
    val resume = if (state?.str("video_id") == videoId) state?.num("timeOffset") ?: 0.0 else 0.0

    // ---- the title itself: muted, playing, from the resume point.
    val again = remember { if (tv) null else Handoff.takeBack("$type/$id/$videoId")?.takeIf { it.stream != null } }
    val player = remember { (again?.player ?: Players.create(ctx)).apply { volume = 0f } }
    var handed by remember { mutableStateOf(false) }
    var cardTexture by remember { mutableStateOf<TextureView?>(null) }
    DisposableEffect(Unit) { onDispose { if (!handed) player.release() } }
    var streams by remember { mutableStateOf(listOfNotNull(again?.stream)) }
    var fetched by remember { mutableStateOf(again != null) }
    var at by remember { mutableIntStateOf(0) }
    var showing by remember { mutableStateOf(false) }
    var aspect by remember { mutableFloatStateOf(16f / 9f) } // the video's own shape (the card shows it cropped to 16:9)
    // The card open: its Hebrew is translated ahead by the engine when no addon has Hebrew for it (like its sources).
    LaunchedEffect(videoId, metaReady) { if (metaReady) videoId?.let { Store.warmTranslation(type, it, meta.str("name")) } }
    LaunchedEffect(videoId, metaReady) {
        // (back from the player: its source, still playing, is this card's; Watch hands it on again)
        if (again != null) return@LaunchedEffect
        val v = videoId?.takeIf { metaReady } ?: return@LaunchedEffect
        val got = mutableListOf<J>()
        // Anime: AnimeIL (Hebrew subtitles) is the first source (server/rank.js), so its answer is waited for, up to 15 s,
        // like the player does; else a slow AnimeIL loses the card to Torrentio and Watch hands that on.
        val ail = st.addons.firstOrNull { Regex("anime\\s*il", RegexOption.IGNORE_CASE).containsMatchIn(it.name) && it.supports("stream", type, v) }
        var ailDone = ail == null
        val anime = if (ail == null) null else async { runCatching { Store.isAnime(meta, id) }.getOrDefault(false) }
        val job = launch {
            Addons.all(st.addons, "stream", type, v) { a, res ->
                if (a == ail) ailDone = true
                val o = st.addons.indexOf(a)
                res?.objs("streams")?.filter(::streamPlayable)?.forEachIndexed { i, s -> got += s.with("_addon" to a.transportUrl, "_addonName" to a.name, "_o" to o, "_i" to i) }
            }
        }
        // The first answers, plus a moment for slower addons higher in the list (the same order the player uses).
        while (got.isEmpty() && job.isActive) delay(150)
        repeat(8) { if (job.isActive) delay(150) }
        val t0 = System.currentTimeMillis()
        if (anime?.await() == true) while (!ailDone && job.isActive && System.currentTimeMillis() - t0 < 15_000) delay(150)
        suspend fun ordered() = Store.rankStreams(got.toList().sortedWith(compareBy({ it.int("_o") ?: 0 }, { it.int("_i") ?: 0 })), null)
        streams = ordered().distinctBy(::streamKey)
        fetched = true
        // Keep late answers as fallbacks without changing the index of a source already playing.
        job.join()
        streams = (streams + ordered()).distinctBy(::streamKey)
    }
    val source = streams.getOrNull(at)
    LaunchedEffect(source, streams.size) {
        if (!full && source != null) streams.drop(at + 1).take(2).forEach { launch { preflight(it) } }
    }
    LaunchedEffect(source) {
        if (handed || full) return@LaunchedEffect
        showing = false
        if (at > 0) player.stop() // a previous decoder must not deliver a late frame during the next check
        val s = source ?: return@LaunchedEffect
        if (again != null && at == 0 && player.playbackState != Player.STATE_IDLE) { player.playWhenReady = true; return@LaunchedEffect } // (its picture comes to this card's view: onRenderedFirstFrame)
        val start = android.os.SystemClock.elapsedRealtime()
        val ok = preflight(s)
        if (full || handed) return@LaunchedEffect // Watch took over while the engine was checking this URL
        if (!ok) { Log.i(PlayerLog.TAG, "preview preflight: skipped #$at"); at++; return@LaunchedEffect }
        val (url, headers) = streamUrl(s)
        player.setMediaSource(Players.source(ctx, url, headers), (resume * 1000).toLong())
        player.prepare()
        player.playWhenReady = true
        // Like the full player: a source gets 10 s to show a picture (a 4K remux the device can't decode may hang without
        // an error), then the next one; the backdrop stays meanwhile.
        delay((10_000 - (android.os.SystemClock.elapsedRealtime() - start)).coerceAtLeast(0L))
        while (!showing && !full && at == streams.lastIndex) delay(500)
        if (!showing && !full && at < streams.lastIndex) at++
    }
    DisposableEffect(source) {
        val index = at
        val l = object : Player.Listener {
            private fun skip() {
                if (full || at != index || source == null) return
                showing = false
                player.pause()
                at++
            }
            override fun onPlayerError(error: PlaybackException) {
                if (!handed && at == index && source != null && error.errorCode in 4000..4999) {
                    streams = preferHd(streams, index)
                }
                skip()
            }
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED || (state == Player.STATE_READY && debridClip(source, player.duration))) skip()
            }
            override fun onRenderedFirstFrame() {
                if (handed || at != index || source == null) return
                if (debridClip(source, player.duration)) return skip()
                showing = true
                Log.i(PlayerLog.TAG, "preview frame pos=${player.currentPosition} muted=${player.volume == 0f} source=${source?.str("_addonName")} #$at")
            }
        }
        player.addListener(l)
        onDispose { player.removeListener(l) }
    }

    // ---- folder-like open (from the poster), and the "portal" on Watch: the playing picture itself grows out of the card
    // into the whole screen (same ExoPlayer, still playing, its sound coming up), then the player screen takes it over.
    // Phone: the player's view is built once while the card is read (its video already on), so PlayerActivity's first frame,
    // which Android waits for before it turns the screen, doesn't pay for the first one (traced: 98 ms on a cold start).
    if (!tv) LaunchedEffect(showing) { if (showing && !Preview.warmView) { delay(1200); if (full) return@LaunchedEffect; Preview.warmView = true
        val t = android.os.SystemClock.uptimeMillis()
        runCatching { android.view.LayoutInflater.from(ctx).inflate(com.kolnoa.app.R.layout.player_no_surface, null) }.onFailure { Log.w(PlayerLog.TAG, "warm view", it) }
        Log.i(PlayerLog.TAG, "warm view ${android.os.SystemClock.uptimeMillis() - t} ms")
    } }
    val calm = calmMotion()
    val open = remember { Animatable(0f) }
    LaunchedEffect(Unit) { open.animateTo(1f, Motion.slow()) }
    var cardBox by remember { mutableStateOf<Rect?>(null) }
    var mediaBox by remember { mutableStateOf<Rect?>(null) }
    var screenBox by remember { mutableStateOf<Rect?>(null) }
    var pending by remember { mutableStateOf<Boolean?>(null) } // Watch pressed before a source was found
    val grow = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    var leaving by remember { mutableStateOf(false) }
    // Phone Watch: the card is held at its size (so it lays out the same in landscape) and its picture flies (fly 0..1).
    val fly = remember { Animatable(0f) }
    var flying by remember { mutableStateOf(false) }
    var flyLive by remember { mutableStateOf(false) } // the video (not its backdrop) is what flies
    var frozen by remember { mutableStateOf<androidx.compose.ui.unit.IntSize?>(null) }
    var cardSize by remember { mutableStateOf(androidx.compose.ui.unit.IntSize.Zero) }
    // Back into the poster it came from, quicker than it came; Browse lets it go over the page that opens under it.
    val close = { if (!full && !leaving) { leaving = true; scope.launch { open.animateTo(0f, tween(200, easing = EaseOutStrong)); Preview.req = null } } }
    val browse = { if (!full && !leaving) { leaving = true; nav.navigate(Routes.detail(type, id)); scope.launch { delay(90); grow.animateTo(1f, tween(180)); Preview.req = null } } }
    val watch = { panel: Boolean ->
        val s = streams.getOrNull(at)
        val p: String? = null // (the player opens on the video alone; its episodes button opens the list)
        if (videoId != null && !full && !leaving) when {
            !tv && (s != null || fetched) -> {
                // Phone, like BobTV: the card's own picture (the video, or its backdrop until the video comes) grows out of the
                // card and turns a quarter until it fills the upright screen sideways; the screen then flips to landscape in a
                // single cut while the picture's turn is undone in that same frame, and the player takes this very player
                // over, still playing. Nothing loads, nothing is created during the animation.
                full = true
                frozen = cardBox?.let { androidx.compose.ui.unit.IntSize(it.width.toInt(), it.height.toInt()) }
                flying = true
                val live = s != null && showing
                flyLive = live
                scope.launch {
                    // Stepped like BobTV's Glide: each frame moves it on by the time since the last one, but never more than
                    // 24 ms, and the first frame not at all. Its first frames are slow (composing the flight, GL shaders:
                    // ~150 ms traced); on the clock (animateTo) the picture was already most of the way when it was first
                    // drawn, so only 1-2 of its frames were seen.
                    var at = 0f; var last = 0L
                    while (at < FLY_MS) {
                        withFrameNanos { now -> if (last != 0L) at += minOf((now - last) / 1e6f, 24f); last = now }
                        fly.snapTo(FLY.transform((at / FLY_MS).coerceAtMost(1f)))
                        if (live) player.volume = fly.value
                    }
                    // Like BobTV: the player is an Activity of its own, landscape from the start. It opens over this page, which
                    // never turns: Android turns only the new window, in one cut (JUMPCUT), once it has drawn; this picture
                    // keeps playing here until then. It takes this very player over, and its picture (Handoff.texture).
                    if (s != null) {
                        Log.i(PlayerLog.TAG, "handoff pos=${player.currentPosition} state=${player.playbackState} playing=${player.isPlaying} flown")
                        Handoff.give(Handoff.Given(player, "$type/$id/$videoId", streamKey(s), showing, flown = live, texture = cardTexture))
                        handed = true
                    }
                    Preview.back = meta
                    ctx.findActivity()?.let { com.kolnoa.app.PlayerActivity.open(it, type, id, videoId, s?.let(::b64)) }
                    delay(4000); Preview.req = null // (a player that never draws doesn't keep it)
                }
            }
            s != null -> {
                full = true
                scope.launch {
                    // Weak boxes (calmMotion): straight to the player, the card just fades over it.
                    if (!calm) grow.animateTo(1f, tween(PORTAL_MS, easing = PORTAL)) { player.volume = value }
                    Log.i(PlayerLog.TAG, "handoff pos=${player.currentPosition} state=${player.playbackState} playing=${player.isPlaying}")
                    Handoff.give(Handoff.Given(player, "$type/$id/$videoId", streamKey(s), showing))
                    handed = true // Back during the animation must still release the card's player.
                    nav.navigate(Routes.player(type, id, videoId, stream = b64(s), panel = p))
                    // The player screen sits under the dialog now: the card stays until the player's own surface has drawn the
                    // picture (it clears Preview.req on its first frame), so nothing goes black or stalls; a slow one is let go.
                    if (calm) grow.animateTo(1f, tween(220))
                    delay(1500)
                    Preview.req = null
                }
            }
            fetched -> { full = true; nav.navigate(Routes.player(type, id, videoId, panel = p)); scope.launch { grow.animateTo(1f, tween(240)); Preview.req = null } } // none played here: the player tries / says so
            else -> pending = panel // pressed before the sources came in
        }
    }
    LaunchedEffect(fetched, pending) { pending?.let { if (fetched) watch(it) } }

    // ---- the picture comes in through black: backdrop -> black -> video, never a hard cut.
    val reveal by animateFloatAsState(if (showing) 1f else 0f, if (showing) tween(if (calm) 360 else 640, easing = LinearEasing) else tween(0), label = "reveal")
    // The portal: the media box goes where the screen is (fitted, centred), its corners straighten, the rest fades away.
    val portal = full && !leaving && !calm && streams.getOrNull(at) != null
    val g = if (portal) grow.value else 0f
    val fade = if (portal) 0f else grow.value

    val watchFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) { delay(80); runCatching { watchFocus.requestFocus() } }

    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BareWindow()
        val dv = LocalView.current
        // (phone: set once as the card opens, never during its flight; a window change mid-flight drops frames)
        if (!tv) SideEffect { (dv.parent as? androidx.compose.ui.window.DialogWindowProvider)?.window?.let { w ->
            if (w.attributes.rotationAnimation != android.view.WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT)
                w.attributes = w.attributes.apply { rotationAnimation = android.view.WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT }
        } }
        // What it is, on the picture on a TV, under it on a phone.
        val body: @Composable ColumnScope.() -> Unit = {
            TitleLogo(meta, if (tv) 84.dp else 64.dp, Modifier.arrive(1), if (tv) 36 else 28)
            Box(Modifier.arrive(2)) { Facts(meta) }
            if (video != null) Text("${episodeLabel(video)}  ${video.str("title") ?: video.str("name") ?: ""}", Modifier.arrive(2), color = K.text, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            (video?.let { it.str("overview") ?: it.str("description") } ?: meta.str("description"))?.let { Text(it, Modifier.arrive(3), color = K.soft, fontSize = if (tv) 15.sp else 14.sp, lineHeight = 21.sp, maxLines = if (tv) 3 else 4, overflow = TextOverflow.Ellipsis) }
            val cast = meta.strs("cast").ifEmpty { meta.objs("links").filter { it.str("category") == "Cast" }.mapNotNull { it.str("name") } }.map(::unescapeHtml)
            if (cast.isNotEmpty()) Text("Starring " + cast.take(4).joinToString(", "), Modifier.arrive(3), color = K.dim, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            // Wraps instead of clipping the second button on a narrow phone ("Brows").
            FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                val label = (if (resume > 0) "Resume" else "Watch") + (video?.let { " " + episodeLabel(it) } ?: "")
                // Never disabled (TV focus would jump away): it waits for the source instead.
                KButton(label, { watch(false) }, Modifier.focusRequester(watchFocus), Icons.Rounded.PlayArrow, primary = true)
                KButton("Browse", browse, icon = Icons.Outlined.Info)
            }
        }
        BoxWithConstraints(Modifier.fillMaxSize().onGloballyPositioned { screenBox = it.boundsInWindow() }
            .drawBehind {
                drawRect(K.bg.copy(alpha = ((0.86f + 0.14f * g) * open.value * (1 - fade)).coerceIn(0f, 1f)))
                if (flying) drawRect(Color.Black, alpha = (fly.value * 1.6f).coerceAtMost(1f))
            }.onTap(close), contentAlignment = Alignment.Center) {
            val sw = constraints.maxWidth.toFloat()
            val sh = constraints.maxHeight.toFloat()
            val density = LocalDensity.current
            Column(
                Modifier
                    .then(frozen?.let { f -> with(density) { Modifier.requiredSize(f.width.toDp(), f.height.toDp()) } }
                        ?: Modifier.widthIn(max = if (tv) 1100.dp else 640.dp).fillMaxWidth(if (tv) 0.86f else 0.94f))
                    .onGloballyPositioned { if (!full) cardBox = it.boundsInWindow(); cardSize = it.size }
                    .graphicsLayer {
                        val c = cardBox
                        val p = open.value
                        // Straight into its final shape: a fade and a small scale (no tall poster morphing into the wide card).
                        if (p != 1f) { scaleX = 0.94f + 0.06f * p; scaleY = scaleX }
                        val m = mediaBox
                        val sc = screenBox
                        if (c != null && m != null && sc != null && g > 0f) {
                            val k = minOf(sc.width / m.width, sc.height / m.height) // fitted: 16:9 fills a TV, sits mid-screen on a phone
                            val z = 1 + (k - 1) * g
                            scaleX = z; scaleY = z
                            // the media box's centre travels to the screen's, the card scaling about its own centre
                            translationX = (m.center.x + (sc.center.x - m.center.x) * g) - c.center.x - z * (m.center.x - c.center.x)
                            translationY = (m.center.y + (sc.center.y - m.center.y) * g) - c.center.y - z * (m.center.y - c.center.y)
                        }
                        alpha = p.coerceIn(0f, 1f) * (1 - fade)
                    }
                    .then(if (flying) Modifier else Modifier.clip(RoundedCornerShape((24f * (1 - g)).dp)))
                    .drawBehind { drawRect(K.surface.copy(alpha = if (flying) (1 - fly.value * 4).coerceIn(0f, 1f) else 1 - g)) }
                    .onTap {}, // taps on the card don't close it
            ) {
                // A title without any artwork still gets a lit panel, not a black box, until its picture comes.
                Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).onGloballyPositioned { if (!full) mediaBox = it.boundsInWindow() }
                    .then(if (flying) Modifier.zIndex(1f) else Modifier)
                    .graphicsLayer {
                        if (flying) {
                            // Like BobTV, only the picture moves: the card is centred on the screen, the picture's centre
                            // travels to the screen's centre while it grows and turns a quarter about its own centre. In
                            // landscape (after the flip) the same end, unturned. The rest of the card fades where it is.
                            val land = sw > sh
                            val k = if (land) 1f else fly.value
                            val col = cardSize
                            val off = size.height / 2 - col.height / 2
                            val a = if (flyLive) aspect else 16f / 9f
                            val (cw, _) = zoomed(size.width, size.height, a)
                            val long = maxOf(sw, sh)
                            val short = minOf(sw, sh)
                            // where the player shows it: Fill covers the screen, Fit fits it (the backdrop always covers)
                            val pw = if (!flyLive || PlayerPrefs.resize == AspectRatioFrameLayout.RESIZE_MODE_ZOOM) maxOf(long, short * a) else minOf(long, short * a)
                            val z = kotlin.math.exp(kotlin.math.ln(pw / cw) * k)
                            rotationZ = if (land) 0f else 90f * k
                            scaleX = z; scaleY = z
                            translationY = -k * off
                        }
                        // Its picture is the video's own shape, cropped to this box; flying, the crop opens up to the whole
                        // picture (no clip at all when the picture is this box's shape: a clip on a turning layer is costly).
                        val a = if (flyLive) aspect else 16f / 9f
                        clip = !flying || kotlin.math.abs(a - 16f / 9f) > 0.02f
                        shape = if (!flying) androidx.compose.ui.graphics.RectangleShape else {
                            val k = fly.value
                            val a = if (flyLive) aspect else 16f / 9f
                            object : androidx.compose.ui.graphics.Shape {
                                override fun createOutline(size: androidx.compose.ui.geometry.Size, layoutDirection: androidx.compose.ui.unit.LayoutDirection, density: androidx.compose.ui.unit.Density): androidx.compose.ui.graphics.Outline {
                                    val (cw, ch) = zoomed(size.width, size.height, a)
                                    val w = size.width + (cw - size.width) * k
                                    val h = size.height + (ch - size.height) * k
                                    // (a plain rectangle: a rounded clip on a turning layer costs an offscreen pass per frame)
                                    return androidx.compose.ui.graphics.Outline.Rectangle(Rect((size.width - w) / 2, (size.height - h) / 2, (size.width + w) / 2, (size.height + h) / 2))
                                }
                            }
                        }
                    }
                    .background(Brush.radialGradient(listOf(Color(0xFF343842), K.surface))).onTap { watch(true) }) {
                    val bg = large(backdropOf(meta)) ?: meta.str("poster") ?: req.meta.str("poster")
                    // The surface is there from the start (the player needs it to draw a first frame); the backdrop covers it until
                    // then, so a slow source shows artwork, never an empty black box.
                    if (reveal > 0f) Box(Modifier.fillMaxSize().background(Color.Black))
                    CardVideo(player, { aspect = it }, { cardTexture = it }, Modifier.layout { m, c ->
                        val bw = c.maxWidth; val bh = c.maxHeight
                        val (w, h) = zoomed(bw.toFloat(), bh.toFloat(), aspect)
                        val pl = m.measure(androidx.compose.ui.unit.Constraints.fixed(w.toInt(), h.toInt()))
                        layout(bw, bh) { pl.place((bw - pl.width) / 2, (bh - pl.height) / 2) }
                    }.graphicsLayer { alpha = ((reveal - 0.5f) * 2).coerceIn(0f, 1f) })
                    if (bg != null && reveal < 0.5f) AsyncImage(bg, null, Modifier.fillMaxSize().graphicsLayer { alpha = 1 - reveal * 2 }, contentScale = ContentScale.Crop)
                    val shade = Modifier.graphicsLayer { compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.ModulateAlpha; alpha = (1 - g * 2).coerceIn(0f, 1f) * (if (flying) (1 - fly.value * 4).coerceIn(0f, 1f) else 1f) }
                    if (tv) {
                        Box(shade.fillMaxSize().background(Brush.horizontalGradient(0f to K.bg.copy(alpha = 0.92f), 0.34f to K.bg.copy(alpha = 0.7f), 0.72f to Color.Transparent)))
                        Box(shade.fillMaxSize().background(Brush.verticalGradient(0.5f to Color.Transparent, 1f to K.bg.copy(alpha = 0.6f))))
                        Column(Modifier.align(Alignment.BottomStart).graphicsLayer { alpha = (1 - g * 3).coerceIn(0f, 1f) }.padding(start = 40.dp, bottom = 36.dp).width(430.dp), verticalArrangement = Arrangement.spacedBy(10.dp), content = body)
                    } else Box(shade.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(0.6f).background(Brush.verticalGradient(listOf(Color.Transparent, K.surface.copy(alpha = 0.75f), K.surface))))
                }
                if (!tv) Column(
                    Modifier.layout { x, c -> val up = 48.dp.roundToPx(); val p = x.measure(c); layout(p.width, (p.height - up).coerceAtLeast(0)) { p.place(0, -up) } }
                        .graphicsLayer { compositingStrategy = androidx.compose.ui.graphics.CompositingStrategy.ModulateAlpha; alpha = (1 - g * 3).coerceIn(0f, 1f) * (if (flying) (1 - fly.value * 4).coerceIn(0f, 1f) else 1f) }.height(300.dp).verticalScroll(rememberScrollState()).padding(start = 22.dp, end = 22.dp, bottom = 24.dp), // (fixed: the card keeps its shape as the details come in)
                    verticalArrangement = Arrangement.spacedBy(10.dp), content = body)
            }
        }
    }
}

/** Phone, Watch to Back: the title's backdrop full-bleed with a small spinner, what shows while the screen turns and the
 *  picture loads (the card and the player screen both draw it, so their hand-over can't be seen). */
@Composable
fun PlayerBackdrop(meta: J?, modifier: Modifier, spinner: Boolean = true, content: @Composable BoxScope.() -> Unit = {}) {
    Box(modifier.background(Brush.radialGradient(listOf(Color(0xFF343842), K.surface)))) {
        val ctx = LocalContext.current
        // The size the card preloaded: the same copy, already in memory, shows at once (a full-size decode took ~1 s).
        meta?.let { large(backdropOf(it)) ?: it.str("poster") }?.let { url ->
            AsyncImage(remember(url) { coil3.request.ImageRequest.Builder(ctx).data(url).size(1280, 720).build() }, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
        if (spinner) Spinner(Modifier.align(Alignment.Center), 36.dp)
        content()
    }
}

/** The size of a picture of shape [a] cropped to fill a [w] x [h] box (zoom). */
private fun zoomed(w: Float, h: Float, a: Float): Pair<Float, Float> = if (a > w / h) h * a to h else w to w / a

/** The card's picture: a TextureView (a SurfaceView ignores the card's animations and can't be turned), laid out at the
 *  video's own shape; the card crops it. [onAspect]: the video's shape once known. */
@androidx.annotation.OptIn(UnstableApi::class)
@Composable
private fun CardVideo(player: ExoPlayer, onAspect: (Float) -> Unit, onView: (TextureView) -> Unit, modifier: Modifier) {
    val aspect by rememberUpdatedState(onAspect)
    AndroidView(
        // In a frame of its own: the player screen can take the TextureView out (and its SurfaceTexture over), leaving a
        // still copy in its place for the frame or two until the card is gone (BobTV Carried.over).
        factory = { c ->
            val t = TextureView(c).apply {
                player.setVideoTextureView(this)
                fun fit(v: VideoSize) { if (v.width > 0 && v.height > 0) aspect(v.width * v.pixelWidthHeightRatio / v.height) }
                fit(player.videoSize)
                val l = object : Player.Listener { override fun onVideoSizeChanged(videoSize: VideoSize) = fit(videoSize) }
                player.addListener(l)
                tag = l
            }
            onView(t)
            android.widget.FrameLayout(c).apply { addView(t, android.widget.FrameLayout.LayoutParams(-1, -1)); tag = t }
        },
        // The full-screen player sets its own surface on the handed-over player; this clears only its own view (not one
        // whose picture was carried over: that one goes on showing it there).
        onRelease = { f -> val t = f.tag as TextureView; player.removeListener(t.tag as Player.Listener); if (t.parent === f) player.clearVideoTextureView(t) },
        modifier = modifier,
    )
}
