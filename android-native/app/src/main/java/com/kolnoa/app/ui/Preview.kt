package com.kolnoa.app.ui

import android.util.Log
import android.view.Gravity
import android.view.TextureView
import android.widget.FrameLayout
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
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
            Addons.all(addons, "stream", type, video) { _, res ->
                val s = res?.objs("streams")?.firstOrNull { streamPlayable(it) } ?: return@all
                if (done) return@all
                done = true
                val (url, headers) = streamUrl(s)
                Store.alive(url, headers)
            }
        }
    }
}

/** The card's player, passed to PlayerScreen for the same title, episode and stream. */
object Handoff {
    class Given(val player: ExoPlayer, val key: String, val streamKey: String, val hasFrame: Boolean)
    private var given: Given? = null
    fun give(g: Given) { given?.player?.release(); given = g }
    /** The next player screen takes it, or it is let go: never left playing muted in the background. */
    fun take(key: String): Given? { val g = given; given = null; if (g != null && g.key != key) { g.player.release(); return null }; return g }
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
private val EASE = CubicBezierEasing(0.2f, 0.9f, 0.25f, 1f)
/** The portal on Watch: quick to leave the card, long soft landing on the full screen (iOS-sheet-like curve). */
private val PORTAL = CubicBezierEasing(0.32f, 0.72f, 0f, 1f)
const val PORTAL_MS = 520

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
    val videoId = remember(meta) { videoOf(meta, item) }
    val video = sortVideos(meta.objs("videos")).firstOrNull { it.str("id") == videoId }.takeIf { seriesOf(meta) }
    val state = item?.obj("state")
    val resume = if (state?.str("video_id") == videoId) state?.num("timeOffset") ?: 0.0 else 0.0

    // ---- the title itself: muted, playing, from the resume point.
    val player = remember { Players.create(ctx).apply { volume = 0f } }
    var handed by remember { mutableStateOf(false) }
    DisposableEffect(Unit) { onDispose { if (!handed) player.release() } }
    var streams by remember { mutableStateOf<List<J>>(emptyList()) }
    var fetched by remember { mutableStateOf(false) }
    var at by remember { mutableIntStateOf(0) }
    var showing by remember { mutableStateOf(false) }
    LaunchedEffect(videoId, metaReady) {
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
    LaunchedEffect(source) {
        if (handed) return@LaunchedEffect
        showing = false
        val s = source ?: return@LaunchedEffect
        streams.drop(at + 1).take(2).forEach { launch { preflight(it) } } // the next two debrid links are checked meanwhile
        if (!preflight(s)) { Log.i(PlayerLog.TAG, "preview preflight: skipped #$at"); at++; return@LaunchedEffect }
        val (url, headers) = streamUrl(s)
        player.setMediaSource(Players.source(ctx, url, headers), (resume * 1000).toLong())
        player.prepare()
        player.playWhenReady = true
        // Like the full player: a source gets 10 s to show a picture (a 4K remux the device can't decode may hang without
        // an error), then the next one; the backdrop stays meanwhile.
        delay(10_000)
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
    val calm = calmMotion()
    val open = remember { Animatable(0f) }
    LaunchedEffect(Unit) { open.animateTo(1f, tween(460, easing = EASE)) }
    var cardBox by remember { mutableStateOf<Rect?>(null) }
    var mediaBox by remember { mutableStateOf<Rect?>(null) }
    var screenBox by remember { mutableStateOf<Rect?>(null) }
    val close = { Preview.req = null }
    var pending by remember { mutableStateOf<Boolean?>(null) } // Watch pressed before a source was found
    val grow = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val watch = { panel: Boolean ->
        val s = streams.getOrNull(at)
        val p = if (panel) "episodes" else null
        if (videoId != null && !full) when {
            s != null -> {
                full = true
                scope.launch {
                    // Weak boxes (calmMotion): straight to the player, the card just fades over it.
                    if (!calm) grow.animateTo(1f, tween(PORTAL_MS, easing = PORTAL)) { player.volume = value }
                    Log.i(PlayerLog.TAG, "handoff pos=${player.currentPosition} state=${player.playbackState} playing=${player.isPlaying}")
                    Handoff.give(Handoff.Given(player, "$type/$id/$videoId", streamKey(s), showing))
                    handed = true // Back during the animation must still release the card's player.
                    nav.navigate(Routes.player(type, id, videoId, stream = b64(s), panel = p))
                    // The player screen sits under the dialog now, on the same picture: give it a moment to draw, then go.
                    if (calm) grow.animateTo(1f, tween(220)) else delay(300)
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
    val portal = full && !calm && streams.getOrNull(at) != null
    val g = if (portal) grow.value else 0f
    val fade = if (portal) 0f else grow.value

    val watchFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) { delay(80); runCatching { watchFocus.requestFocus() } }

    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().onGloballyPositioned { screenBox = it.boundsInWindow() }
            .background(Color.Black.copy(alpha = ((0.62f + 0.38f * g) * open.value * (1 - fade)).coerceIn(0f, 1f))).clickable(remember { MutableInteractionSource() }, null) { close() }, contentAlignment = Alignment.Center) {
            Column(
                Modifier
                    .widthIn(max = if (tv) 880.dp else 640.dp).fillMaxWidth(if (tv) 0.7f else 0.94f)
                    .onGloballyPositioned { if (!full) cardBox = it.boundsInWindow() }
                    .graphicsLayer {
                        val c = cardBox
                        val r = req.from
                        val p = open.value
                        // Grows out of the poster: from its centre and width to the card's.
                        if (c != null && r != null && p < 1f) {
                            val s0 = (r.width / c.width).coerceIn(0.1f, 1f)
                            scaleX = s0 + (1 - s0) * p; scaleY = scaleX
                            translationX = (r.center.x - c.center.x) * (1 - p); translationY = (r.center.y - c.center.y) * (1 - p)
                        }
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
                        alpha = (0.3f + 0.7f * p) * (1 - fade)
                    }
                    .clip(RoundedCornerShape((18f * (1 - g)).dp)).background(K.surface.copy(alpha = 1 - g))
                    .clickable(remember { MutableInteractionSource() }, null) {}, // taps on the card don't close it
            ) {
                // A title without any artwork still gets a lit panel, not a black box, until its picture comes.
                Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).onGloballyPositioned { if (!full) mediaBox = it.boundsInWindow() }
                    .background(Brush.radialGradient(listOf(K.accent.copy(alpha = 0.45f), K.surface))).clickable(remember { MutableInteractionSource() }, null) { watch(true) }) {
                    val bg = meta.str("background") ?: req.meta.str("background") ?: meta.str("poster") ?: req.meta.str("poster")
                    // The surface is there from the start (the player needs it to draw a first frame); the backdrop covers it until
                    // then, so a slow source shows artwork, never an empty black box.
                    if (reveal > 0f) Box(Modifier.fillMaxSize().background(Color.Black))
                    CardVideo(player, Modifier.fillMaxSize().graphicsLayer { alpha = ((reveal - 0.5f) * 2).coerceIn(0f, 1f) })
                    if (bg != null && reveal < 0.5f) AsyncImage(bg, null, Modifier.fillMaxSize().graphicsLayer { val z = 1.1f - 0.1f * open.value; scaleX = z; scaleY = z; alpha = 1 - reveal * 2 }, contentScale = ContentScale.Crop)
                    Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(0.6f).graphicsLayer { alpha = 1 - g }.background(Brush.verticalGradient(listOf(Color.Transparent, K.surface.copy(alpha = 0.75f), K.surface))))
                }
                Column(Modifier.offset(y = (-56).dp).graphicsLayer { alpha = (1 - g * 3).coerceIn(0f, 1f) }.padding(horizontal = 28.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    val logo = meta.str("logo")
                    var logoOk by remember { mutableStateOf(true) }
                    if (logo != null && logoOk) AsyncImage(logo, meta.str("name"), Modifier.height(if (tv) 90.dp else 64.dp).widthIn(max = 360.dp), alignment = Alignment.CenterStart, onError = { logoOk = false })
                    else Text(meta.str("name") ?: "", color = K.text, fontSize = if (tv) 34.sp else 26.sp, fontWeight = FontWeight.Bold)
                    val genres = meta.strs("genres").ifEmpty { meta.objs("links").filter { it.str("category") == "Genres" }.mapNotNull { it.str("name") } }
                    Text(listOfNotNull(meta.str("releaseInfo"), meta.str("runtime"), meta.str("imdbRating")?.let { "★ $it" }, *genres.take(3).toTypedArray()).joinToString("  ·  "),
                        color = K.muted, fontWeight = FontWeight.Medium, fontSize = 14.sp)
                    if (video != null) Text("${episodeLabel(video)}  ${video.str("title") ?: video.str("name") ?: ""}" + ((video.str("overview") ?: video.str("description"))?.let { " — $it" } ?: ""),
                        color = K.text, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    meta.str("description")?.let { Text(it, color = K.text.copy(alpha = 0.82f), fontSize = 15.sp, lineHeight = 21.sp, maxLines = 4, overflow = TextOverflow.Ellipsis) }
                    val cast = meta.strs("cast").ifEmpty { meta.objs("links").filter { it.str("category") == "Cast" }.mapNotNull { it.str("name") } }.map(::unescapeHtml)
                    if (cast.isNotEmpty()) Text("Starring " + cast.take(4).joinToString(", "), color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    // Wraps instead of clipping the second button on a narrow phone ("Brows").
                    FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        val label = (if (resume > 0) "Resume" else "Watch") + (video?.let { " " + episodeLabel(it) } ?: "")
                        // Never disabled (TV focus would jump away): it waits for the source instead.
                        KButton(label, { watch(false) }, Modifier.focusRequester(watchFocus), Icons.Filled.PlayArrow, primary = true)
                        KButton("Browse", { if (!full) { close(); nav.navigate(Routes.detail(type, id)) } }, icon = Icons.Filled.Info)
                    }
                }
            }
        }
    }
}

/** The card's picture: a TextureView, not PlayerView's SurfaceView — a SurfaceView in the dialog window sat a status bar
 *  lower than the card (a black band on top) and ignores the card's open / grow animation. Cropped to fill (zoom). */
@androidx.annotation.OptIn(UnstableApi::class)
@Composable
private fun CardVideo(player: ExoPlayer, modifier: Modifier) {
    AndroidView(
        factory = { c ->
            AspectRatioFrameLayout(c).apply {
                resizeMode = AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                val tv = TextureView(c)
                addView(tv, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.CENTER))
                player.setVideoTextureView(tv)
                fun fit(v: VideoSize) { if (v.width > 0 && v.height > 0) setAspectRatio(v.width * v.pixelWidthHeightRatio / v.height) }
                fit(player.videoSize)
                val l = object : Player.Listener { override fun onVideoSizeChanged(videoSize: VideoSize) = fit(videoSize) }
                player.addListener(l)
                tag = tv to l
            }
        },
        // The full-screen player sets its own surface on the handed-over player; this clears only its own view.
        onRelease = { @Suppress("UNCHECKED_CAST") (it.tag as Pair<TextureView, Player.Listener>).let { (tv, l) -> player.removeListener(l); player.clearVideoTextureView(tv) } },
        modifier = modifier,
    )
}
