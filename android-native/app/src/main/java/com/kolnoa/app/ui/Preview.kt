package com.kolnoa.app.ui

import android.util.Log
import android.view.Gravity
import android.view.TextureView
import android.widget.FrameLayout
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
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
import androidx.compose.ui.platform.LocalConfiguration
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
        val job = launch {
            Addons.all(st.addons, "stream", type, v) { a, res ->
                val o = st.addons.indexOf(a)
                res?.objs("streams")?.filter(::streamPlayable)?.forEachIndexed { i, s -> got += s.with("_addon" to a.transportUrl, "_addonName" to a.name, "_o" to o, "_i" to i) }
            }
        }
        // The first answers, plus a moment for slower addons higher in the list (the same order the player uses).
        while (got.isEmpty() && job.isActive) delay(150)
        repeat(8) { if (job.isActive) delay(150) }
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
        val (url, headers) = streamUrl(s)
        player.setMediaSource(Players.source(ctx, url, headers), (resume * 1000).toLong())
        player.prepare()
        player.playWhenReady = true
        // Like the full player: a source gets 10 s to show a picture (a 4K remux the device can't decode may hang without
        // an error), then the next one; the backdrop stays meanwhile.
        delay(10_000)
        while (!showing && !handed && at == streams.lastIndex) delay(500)
        if (!showing && !handed && at < streams.lastIndex) at++
    }
    DisposableEffect(source) {
        val index = at
        val l = object : Player.Listener {
            private fun skip() {
                if (handed || at != index || source == null) return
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

    // ---- folder-like open (from the poster), and the grow into the full-screen player on Watch.
    val open = remember { Animatable(0f) }
    LaunchedEffect(Unit) { open.animateTo(1f, tween(460, easing = EASE)) }
    var cardBox by remember { mutableStateOf<Rect?>(null) }
    val conf = LocalConfiguration.current
    val close = { Preview.req = null }
    var pending by remember { mutableStateOf<Boolean?>(null) } // Watch pressed before a source was found
    val watch = { panel: Boolean ->
        val s = streams.getOrNull(at)
        val p = if (panel) "episodes" else null
        if (videoId != null && !full) when {
            s != null -> {
                full = true
                handed = true
                Log.i(PlayerLog.TAG, "handoff pos=${player.currentPosition} state=${player.playbackState} playing=${player.isPlaying}")
                Handoff.give(Handoff.Given(player, "$type/$id/$videoId", streamKey(s), showing))
                nav.navigate(Routes.player(type, id, videoId, stream = b64(s), panel = p))
            }
            fetched -> { full = true; nav.navigate(Routes.player(type, id, videoId, panel = p)) } // none played here: the player tries / says so
            else -> pending = panel // pressed before the sources came in
        }
    }
    LaunchedEffect(fetched, pending) { pending?.let { if (fetched) watch(it) } }
    LaunchedEffect(full) { if (full) { delay(350); Preview.req = null } }
    val grow = remember { Animatable(0f) }
    LaunchedEffect(full) { if (full) grow.animateTo(1f, tween(320, easing = EASE)) }

    val watchFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) { delay(80); runCatching { watchFocus.requestFocus() } }

    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.62f * open.value * (1 - grow.value))).clickable(remember { MutableInteractionSource() }, null) { close() }, contentAlignment = Alignment.Center) {
            Column(
                Modifier
                    .widthIn(max = if (tv) 880.dp else 640.dp).fillMaxWidth(if (tv) 0.7f else 0.94f)
                    .onGloballyPositioned { cardBox = it.boundsInWindow() }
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
                        if (c != null && grow.value > 0f) { // Watch: to the whole screen
                            val g = grow.value
                            val sw = conf.screenWidthDp.dp.toPx() / c.width
                            scaleX = 1 + (sw - 1) * g; scaleY = scaleX
                        }
                        alpha = (0.3f + 0.7f * p) * (1 - grow.value) // fades into the player growing underneath
                    }
                    .clip(RoundedCornerShape(18.dp)).background(K.surface)
                    .clickable(remember { MutableInteractionSource() }, null) {}, // taps on the card don't close it
            ) {
                // A title without any artwork still gets a lit panel, not a black box, until its picture comes.
                Box(Modifier.fillMaxWidth().aspectRatio(16f / 9f).background(Brush.radialGradient(listOf(K.accent.copy(alpha = 0.45f), K.surface))).clickable(remember { MutableInteractionSource() }, null) { watch(true) }) {
                    val bg = meta.str("background") ?: req.meta.str("background") ?: meta.str("poster") ?: req.meta.str("poster")
                    // The surface is there from the start (the player needs it to draw a first frame); the backdrop covers it until
                    // then, so a slow source shows artwork, never an empty black box.
                    CardVideo(player, Modifier.fillMaxSize().graphicsLayer { alpha = if (showing) 1f else 0f })
                    if (bg != null && !showing) AsyncImage(bg, null, Modifier.fillMaxSize().graphicsLayer { val z = 1.1f - 0.1f * open.value; scaleX = z; scaleY = z }, contentScale = ContentScale.Crop)
                    Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().fillMaxHeight(0.6f).background(Brush.verticalGradient(listOf(Color.Transparent, K.surface.copy(alpha = 0.75f), K.surface))))
                }
                Column(Modifier.offset(y = (-56).dp).padding(horizontal = 28.dp).verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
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
                        KButton("Browse", { close(); nav.navigate(Routes.detail(type, id)) }, icon = Icons.Filled.Info)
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
