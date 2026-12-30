package com.kolnoa.app.ui.screens

import androidx.compose.material.icons.rounded.Check
import androidx.compose.ui.text.style.TextOverflow
import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.graphics.Color as AColor
import android.graphics.Typeface
import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.VolumeUp
import androidx.compose.material.icons.rounded.BrightnessMedium
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.ui.input.pointer.pointerInput
import android.media.AudioManager
import android.view.WindowManager
import kotlin.math.roundToInt
import androidx.compose.runtime.*
import kotlinx.coroutines.flow.first
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import android.util.Log
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.text.Cue
import com.kolnoa.app.data.Store
import com.kolnoa.app.data.str
import androidx.media3.common.MediaItem
import android.net.Uri
import androidx.media3.common.Format
import androidx.media3.datasource.DataSourceUtil
import androidx.media3.datasource.DataSpec
import androidx.media3.exoplayer.source.BundledExtractorsAdapter
import androidx.media3.extractor.DefaultExtractorsFactory
import androidx.media3.extractor.DiscardingTrackOutput
import androidx.media3.extractor.Extractor
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.PositionHolder
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import androidx.media3.common.MimeTypes
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import androidx.media3.ui.SubtitleView
import com.kolnoa.app.data.Http
import com.kolnoa.app.ui.*
import java.util.Locale

@OptIn(UnstableApi::class)
object Players {
    /** Every player starts with the profile's languages. Text: the default language only, and a track flagged "default"
     *  in the file (often English) is not picked for that flag alone — the fallback language and addon files are the
     *  screen's call once it knows what exists. Media3 matches 'heb' / 'he' / 'iw' alike (it normalises both sides).
     *  Switching later is a track-selection override, never a reload. */
    fun create(ctx: Context): ExoPlayer = ExoPlayer.Builder(ctx)
        // Generous buffers: IPTV and debrid links stall less with more read-ahead.
        .setLoadControl(DefaultLoadControl.Builder().setBufferDurationsMs(20_000, 120_000, 2_500, 5_000).build())
        .build().apply {
            val st = Store.s.settings
            trackSelectionParameters = trackSelectionParameters.buildUpon()
                .setPreferredTextLanguages(*listOfNotNull(st.str("subtitlesLanguage")?.takeIf { it.isNotBlank() }).toTypedArray())
                .setIgnoredTextSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                .apply { st.str("audioLanguage")?.takeIf { it.isNotBlank() }?.let { setPreferredAudioLanguage(it) } }
                .build()
            addListener(PlayerLog(this))
        }

    fun source(ctx: Context, url: String, headers: Map<String, String>): MediaSource {
        val http = OkHttpDataSource.Factory(Http.client).setDefaultRequestProperties(headers)
        val item = MediaItem.Builder().setUri(url)
            .apply { if (Regex("\\.m3u8($|\\?)").containsMatchIn(url)) setMimeType(MimeTypes.APPLICATION_M3U8) }
            .build()
        return DefaultMediaSourceFactory(DefaultDataSource.Factory(ctx, http)).createMediaSource(item)
    }
}

/** ExoPlayer's surface + subtitle renderer; controls are drawn in Compose on top. */
@OptIn(UnstableApi::class)
@Composable
fun VideoSurface(player: ExoPlayer, modifier: Modifier = Modifier, subtitleScale: Float = 1f, resize: Int = PlayerPrefs.resize, raised: Boolean = false, ownSubs: Boolean = true, show: Boolean = true, video: Boolean = true) {
    AndroidView(
        factory = { ctx ->
            // (video = false: subtitles only, over a CarriedVideo; no surface of its own, so the player's output is untouched)
            (if (video) PlayerView(ctx) else android.view.LayoutInflater.from(ctx).inflate(com.kolnoa.app.R.layout.player_no_surface, null) as PlayerView).apply {
                useController = false
                isFocusable = false
                descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
                setShutterBackgroundColor(if (video) AColor.BLACK else AColor.TRANSPARENT)
                setBackgroundColor(if (video) AColor.BLACK else AColor.TRANSPARENT)
                resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                keepScreenOn = true
                subtitleView?.let { styleSubtitles(it, subtitleScale) }
                this.player = player
            }
        },
        // Subtitles sit above the seek bar and buttons while the controls are up.
        update = {
            it.player = player; it.resizeMode = resize
            it.subtitleView?.setBottomPaddingFraction(if (raised) 0.24f else subBottom())
            it.subtitleView?.visibility = if (ownSubs) android.view.View.VISIBLE else android.view.View.GONE // the track still decodes (sync reference)
            it.videoSurfaceView?.visibility = if (show) android.view.View.VISIBLE else android.view.View.INVISIBLE // (no surface: nothing can show)
        },
        onRelease = { it.player = null }, // (the player may live on, handed back to the card: no listener left on a gone view)
        modifier = modifier,
    )
}

/** Phone, flown from the card (BobTV Carried.over): the card's TextureView is taken out of the card and its SurfaceTexture
 *  set on this screen's own view. The decoder's output never changes: no new surface, no decoder reconfigure, no frozen
 *  picture while the player screen sets up (measured: 0.7-1.5 s with a surface of its own). The card is let go once this
 *  view has drawn a picture. */
@OptIn(UnstableApi::class)
@Composable
fun CarriedVideo(player: ExoPlayer, from: android.view.TextureView, onShown: () -> Unit, modifier: Modifier = Modifier, resize: Int = PlayerPrefs.resize, show: Boolean = true, kept: () -> Boolean = { false }) {
    val shown by androidx.compose.runtime.rememberUpdatedState(onShown)
    AndroidView(
        factory = { ctx ->
            val box = AspectRatioFrameLayout(ctx)
            val to = android.view.TextureView(ctx)
            box.addView(to, android.widget.FrameLayout.LayoutParams(-1, -1))
            fun fit(v: androidx.media3.common.VideoSize) { if (v.width > 0 && v.height > 0) box.setAspectRatio(v.width * v.pixelWidthHeightRatio / v.height) }
            fit(player.videoSize)
            val l = object : Player.Listener { override fun onVideoSizeChanged(videoSize: androidx.media3.common.VideoSize) = fit(videoSize) }
            player.addListener(l)
            val sheet = from.surfaceTexture!!
            var first = true
            val keep = object : android.view.TextureView.SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(t: android.graphics.SurfaceTexture, w: Int, h: Int) {}
                override fun onSurfaceTextureSizeChanged(t: android.graphics.SurfaceTexture, w: Int, h: Int) {}
                override fun onSurfaceTextureDestroyed(t: android.graphics.SurfaceTexture) = false // let go of with the player, below
                override fun onSurfaceTextureUpdated(t: android.graphics.SurfaceTexture) {
                    if (first) { first = false; android.util.Log.i(PlayerLog.TAG, "carried first frame pos=${player.currentPosition}"); to.postOnAnimation { to.postOnAnimation { shown() } } }
                }
            }
            from.surfaceTextureListener = keep
            // (the card shows a copy of this very moment for the frame or two until it is gone)
            (from.parent as? ViewGroup)?.let { at ->
                runCatching { from.getBitmap(maxOf(2, from.width / 2), maxOf(2, from.height / 2)) }.getOrNull()?.let { b ->
                    at.addView(android.widget.ImageView(at.context).apply { scaleType = android.widget.ImageView.ScaleType.FIT_XY; setImageBitmap(b) }, at.indexOfChild(from))
                }
                at.removeView(from)
            }
            to.surfaceTextureListener = keep
            to.setSurfaceTexture(sheet)
            android.util.Log.i(PlayerLog.TAG, "carried over pos=${player.currentPosition} state=${player.playbackState}")
            android.widget.FrameLayout(ctx).apply {
                setBackgroundColor(AColor.BLACK)
                addView(box, android.widget.FrameLayout.LayoutParams(-1, -1, android.view.Gravity.CENTER))
                tag = Triple(box, l, sheet)
            }
        },
        update = { f ->
            val (box, _, _) = @Suppress("UNCHECKED_CAST") (f.tag as Triple<AspectRatioFrameLayout, Player.Listener, android.graphics.SurfaceTexture>)
            box.resizeMode = resize
            f.visibility = if (show) android.view.View.VISIBLE else android.view.View.INVISIBLE
        },
        onRelease = { f ->
            val (_, l, sheet) = @Suppress("UNCHECKED_CAST") (f.tag as Triple<AspectRatioFrameLayout, Player.Listener, android.graphics.SurfaceTexture>)
            player.removeListener(l)
            // Handed back to the card: it sets its own view on the player (clearing here would blank the card); the sheet goes
            // once that is surely done.
            if (kept()) android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ sheet.release() }, 3000)
            else { player.clearVideoSurface(); sheet.release() } // (before the sheet goes: never rendering into a released one)
        },
        modifier = modifier,
    )
}

@OptIn(UnstableApi::class)
fun subBottom() = SUB_POSITIONS[subPosIndex(com.kolnoa.app.data.Store.s.settings)].second

/** Settings › Subtitles: style (Outline / Shadow / Box) and how high above the bottom. */
private fun styleSubtitles(v: SubtitleView, scale: Float) {
    val s = com.kolnoa.app.data.Store.s.settings
    v.setStyle(when (subStyleIndex(s)) {
        1 -> CaptionStyleCompat(AColor.WHITE, AColor.TRANSPARENT, AColor.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW, AColor.BLACK, Typeface.DEFAULT_BOLD)
        2 -> CaptionStyleCompat(AColor.WHITE, 0xB3000000.toInt(), AColor.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_NONE, AColor.BLACK, Typeface.DEFAULT_BOLD)
        else -> CaptionStyleCompat(AColor.WHITE, AColor.TRANSPARENT, AColor.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_OUTLINE, AColor.BLACK, Typeface.DEFAULT_BOLD)
    })
    v.setFractionalTextSize(0.0533f * scale)
}

data class SubCue(val start: Long, val end: Long, val text: CharSequence)

/** An addon's subtitle file, drawn over the video exactly like the player's own (same view, same style) but fed from
 *  the engine's cues: choosing or changing it never touches the media, so there is no reload and no buffering. */
@OptIn(UnstableApi::class)
@Composable
fun ExtSubtitles(player: ExoPlayer, cues: List<SubCue>, subtitleScale: Float, raised: Boolean, modifier: Modifier = Modifier) {
    var shown by remember { mutableStateOf<SubCue?>(null) }
    LaunchedEffect(cues) {
        shown = null
        if (cues.isEmpty()) return@LaunchedEffect
        while (true) {
            val t = player.currentPosition
            if (shown?.let { t in it.start until it.end } != true) shown = cues.firstOrNull { t in it.start until it.end }
            kotlinx.coroutines.delay(100)
        }
    }
    AndroidView(
        factory = { ctx -> SubtitleView(ctx).also { styleSubtitles(it, subtitleScale) } },
        update = { v ->
            v.setBottomPaddingFraction(if (raised) 0.24f else subBottom())
            v.setCues(shown?.let { listOf(Cue.Builder().setText(it.text).build()) } ?: emptyList())
        },
        modifier = modifier,
    )
}

/** Player events in logcat (tag KolnoaPlayer): the E2E suite reads them to prove a track switch didn't reload or buffer. */
@OptIn(UnstableApi::class)
class PlayerLog(private val p: ExoPlayer) : Player.Listener {
    override fun onPlaybackStateChanged(state: Int) { Log.i(TAG, "state=$state pos=${p.currentPosition}") }
    override fun onPositionDiscontinuity(old: Player.PositionInfo, new: Player.PositionInfo, reason: Int) { Log.i(TAG, "discontinuity reason=$reason ${old.positionMs}->${new.positionMs}") }
    override fun onTracksChanged(tracks: Tracks) {
        fun sel(type: Int) = tracks.groups.filter { it.type == type }.flatMap { g -> (0 until g.length).filter { g.isTrackSelected(it) }.map { g.getTrackFormat(it).language ?: "und" } }
        Log.i(TAG, "tracks text=${sel(C.TRACK_TYPE_TEXT)} audio=${sel(C.TRACK_TYPE_AUDIO)} pos=${p.currentPosition}")
    }
    companion object { const val TAG = "KolnoaPlayer" }
}

/** Full screen while a player is open: system bars hidden, phones turn to landscape. */
@Composable
fun Immersive() {
    val view = LocalView.current
    val tv = LocalTv.current
    DisposableEffect(Unit) {
        val act = view.context as? Activity
        val w = act?.window
        val c = w?.let { WindowCompat.getInsetsController(it, view) }
        // 1.4.6: the player in the page's own window (Continue watching, a title's page, Downloads) was hidden once only,
        // and Android (Samsung One UI above all) brings the status bar back after the turn, a menu, Recents or a swipe.
        // Both windows now re-hide on focus back and on resume, draw under the bars and into the camera cutout.
        val cutout = w?.attributes?.layoutInDisplayCutoutMode
        if (w != null) {
            WindowCompat.setDecorFitsSystemWindows(w, false)
            if (android.os.Build.VERSION.SDK_INT >= 28) w.attributes = w.attributes.apply { layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES }
        }
        if (act != null) com.kolnoa.app.PlayerActivity.hideBars(act)
        val focus = android.view.ViewTreeObserver.OnWindowFocusChangeListener { if (it && act != null) com.kolnoa.app.PlayerActivity.hideBars(act) }
        view.viewTreeObserver.addOnWindowFocusChangeListener(focus)
        val owner = act as? androidx.lifecycle.LifecycleOwner
        val resume = androidx.lifecycle.LifecycleEventObserver { _, e -> if (e == androidx.lifecycle.Lifecycle.Event.ON_RESUME && act != null) com.kolnoa.app.PlayerActivity.hideBars(act) }
        owner?.lifecycle?.addObserver(resume)
        onDispose {
            view.viewTreeObserver.takeIf { it.isAlive }?.removeOnWindowFocusChangeListener(focus)
            owner?.lifecycle?.removeObserver(resume)
            if (act !is com.kolnoa.app.PlayerActivity && cutout != null && android.os.Build.VERSION.SDK_INT >= 28) w.attributes = w.attributes.apply { layoutInDisplayCutoutMode = cutout }
            w?.let { it.attributes = it.attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE } } // undo swipe brightness
            if (!tv && act != null) turnNow(act, false) // (already upright when left by Back)
            // (PlayerActivity: its next episode replaces this screen in the same window, which stays immersive)
            if (act !is com.kolnoa.app.PlayerActivity) c?.show(WindowInsetsCompat.Type.systemBars())
        }
    }
    // Turn once the card's dialog window is gone and this screen (the backdrop, never the video: see PlayerScreen) has been
    // put on screen: Android holds the last shown frame while every window redraws turned, so that frame must be ours.
    if (!tv) LaunchedEffect(Unit) {
        snapshotFlow { com.kolnoa.app.ui.Preview.req == null }.first { it }
        repeat(3) { androidx.compose.runtime.withFrameNanos {} }
        (view.context as? Activity)?.let { act -> // (hidden while the card's window had focus: the status bar stayed)
            act.window?.let { WindowCompat.getInsetsController(it, view).hide(WindowInsetsCompat.Type.systemBars()) }
            turnNow(act, true)
        }
    }
}

/** Choices that outlive one player: the picture mode applies to every video until changed. */
/** The timings of a video's own subtitle track seen so far (the reference a subtitle file is synced to), kept per video and
 *  track so a resume, a re-watch or another subtitle file lines up at once. At most 40 videos. */
object RefStore {
    private fun prefs(ctx: android.content.Context) = ctx.getSharedPreferences("subsync-ref", android.content.Context.MODE_PRIVATE)
    private fun name(key: String) = key.hashCode().toUInt().toString(36)
    private fun pairs(s: String?) = s.orEmpty().split(';').filter { it.isNotEmpty() }.map { val (a, b) = it.split(','); a.toDouble() to b.toDouble() }
    private fun text(l: List<Pair<Double, Double>>) = l.joinToString(";") { String.format(java.util.Locale.US, "%.2f,%.2f", it.first, it.second) }
    /** The reference lines seen so far for a video, and the stretches of it that were read whole. */
    fun load(ctx: android.content.Context, key: String): Pair<List<Pair<Double, Double>>, List<Pair<Double, Double>>> = runCatching {
        prefs(ctx).getString(name(key), null)?.split('|')?.let { pairs(it.getOrNull(1)) to pairs(it.getOrNull(2)) }
    }.getOrNull() ?: (emptyList<Pair<Double, Double>>() to emptyList())
    fun save(ctx: android.content.Context, key: String, cues: List<Pair<Double, Double>>, spans: List<Pair<Double, Double>>) {
        val p = prefs(ctx)
        val e = p.edit().putString(name(key), "${System.currentTimeMillis()}|${text(cues)}|${text(spans)}")
        val others = p.all.keys - name(key)
        if (others.size >= 40) others.sortedBy { p.getString(it, null)?.substringBefore('|')?.toLongOrNull() ?: 0L }.take(others.size - 39).forEach { e.remove(it) }
        e.apply()
    }
}

/** Start times of one of the video's own subtitle tracks over a stretch of the file, read with ExoPlayer's extractors
 *  without playing it: the timing reference for subtitle sync, from the loading screen on and ahead of the picture. The
 *  track is interleaved with the video, so reading a stretch downloads that stretch of the file. */
@OptIn(UnstableApi::class)
class RefReader(ctx: Context, private val url: String, headers: Map<String, String>, private val track: Format) {
    private val source = DefaultDataSource.Factory(ctx, OkHttpDataSource.Factory(Http.client).setDefaultRequestProperties(headers))
    /** The file's size in bytes, once a read has opened it. */
    var length = C.LENGTH_UNSET.toLong(); private set

    /** The track's lines (start, start + 2 s) from about [fromS] to [toS]; null if the file has no index to seek with.
     *  Blocking: run it interruptible. */
    fun read(fromS: Double, toS: Double): List<Pair<Double, Double>>? {
        val ds = source.createDataSource()
        val uri = Uri.parse(url)
        val times = mutableListOf<Double>()
        var seekMap: SeekMap? = null
        var lastUs = 0L
        val output = object : ExtractorOutput {
            override fun track(id: Int, type: Int): TrackOutput = object : TrackOutput by DiscardingTrackOutput() {
                var min = -1 // bytes a line has more than, or -1: not the reference track
                override fun format(format: Format) {
                    val mine = type == C.TRACK_TYPE_TEXT && (format.id == track.id || track.id == null && sameLang(format.language, track.language))
                    // A picture line is kilobytes, the one that clears it a few dozen bytes; an empty MP4 text sample is 2.
                    min = if (!mine) -1 else if (format.sampleMimeType in PICTURE_SUBS) 200 else 2
                }
                override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) {
                    lastUs = maxOf(lastUs, timeUs)
                    if (min >= 0 && size > min) times += timeUs / 1e6
                }
            }
            override fun endTracks() {}
            override fun seekMap(m: SeekMap) { seekMap = m }
        }
        val extractor = BundledExtractorsAdapter(DefaultExtractorsFactory().setTextTrackTranscodingEnabled(false))
        val pos = PositionHolder()
        var at = 0L; var seekUs = C.TIME_UNSET; var jumped = fromS < 1
        try {
            while (true) {
                val n = ds.open(DataSpec.Builder().setUri(uri).setPosition(at).build())
                if (n != C.LENGTH_UNSET.toLong()) length = at + n
                extractor.init(ds, uri, ds.responseHeaders, at, if (n == C.LENGTH_UNSET.toLong()) n else at + n, output)
                if (seekUs != C.TIME_UNSET) { extractor.seek(at, seekUs); seekUs = C.TIME_UNSET }
                var r = Extractor.RESULT_CONTINUE
                while (r == Extractor.RESULT_CONTINUE) {
                    if (Thread.interrupted()) throw java.io.InterruptedIOException()
                    r = extractor.read(pos)
                    val m = seekMap
                    if (!jumped && m != null) { // the header is read: on to the stretch asked for
                        if (!m.isSeekable) return null
                        jumped = true
                        val p = m.getSeekPoints((fromS * 1e6).toLong()).first
                        pos.position = p.position; seekUs = p.timeUs; times.clear(); lastUs = 0; r = Extractor.RESULT_SEEK
                    }
                    if (jumped && lastUs > toS * 1e6) return times.map { it to it + 2 }
                }
                if (r == Extractor.RESULT_END_OF_INPUT) return times.map { it to it + 2 }
                at = pos.position
                DataSourceUtil.closeQuietly(ds)
            }
        } finally { extractor.release(); DataSourceUtil.closeQuietly(ds) }
    }
    private companion object { val PICTURE_SUBS = setOf(MimeTypes.APPLICATION_PGS, MimeTypes.APPLICATION_VOBSUB, MimeTypes.APPLICATION_DVBSUBS) }
}

/** The stretches read so far, with [s] added (sorted, overlapping ones merged). */
fun addSpan(spans: List<Pair<Double, Double>>, s: Pair<Double, Double>): List<Pair<Double, Double>> {
    val out = mutableListOf<Pair<Double, Double>>()
    for (x in (spans + s).sortedBy { it.first }) { val l = out.lastOrNull(); if (l != null && x.first <= l.second + 1) out[out.size - 1] = l.first to maxOf(l.second, x.second) else out += x }
    return out
}

/** The next stretch of the video's own track to read, or null: where the playhead is if it has not been read; then any
 *  gap where the found shift changes (read sparsely, the change is somewhere in it); then ahead of the playhead.
 *  The same as nextRead in client/src/lib/refsync.js. */
fun nextRead(spans: List<Pair<Double, Double>>, pos: Double, win: Double, ahead: Double, step: Double, end: Double, boundaries: List<Double>): Pair<Double, Double>? {
    if (pos >= end) return null
    fun at(x: Double) = spans.find { x >= it.first - 1 && x < it.second }
    val here = at(pos) ?: return maxOf(0.0, pos - 20).let { it to minOf(end, it + win) }
    for (b in boundaries) {
        if (b < pos - 60 || at(b) != null) continue
        val from = spans.lastOrNull { it.second <= b }?.second ?: maxOf(0.0, b - win)
        return from to minOf(spans.firstOrNull { it.first > b }?.first ?: end, from + win)
    }
    var frontier = here.second
    for ((a, b) in spans) if (a <= frontier + step && b > frontier) frontier = b
    if (frontier >= pos + ahead || frontier >= end) return null
    val from = frontier + step - win
    return from to minOf(end, from + win)
}

object PlayerPrefs {
    var bingeGroup: String? = null // the next episode prefers a stream from the same binge group (same addon / release)
    var resize by mutableIntStateOf(AspectRatioFrameLayout.RESIZE_MODE_FIT)
}

@OptIn(UnstableApi::class)
/** The picture mode's short name, and the next one (the Fit / Fill / Stretch button in the controls cycles them). */
fun pictureName(m: Int = PlayerPrefs.resize) = when (m) { AspectRatioFrameLayout.RESIZE_MODE_ZOOM -> "Fill"; AspectRatioFrameLayout.RESIZE_MODE_FILL -> "Stretch"; else -> "Fit" }
@OptIn(UnstableApi::class)
fun nextPicture() { PlayerPrefs.resize = when (PlayerPrefs.resize) { AspectRatioFrameLayout.RESIZE_MODE_FIT -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM; AspectRatioFrameLayout.RESIZE_MODE_ZOOM -> AspectRatioFrameLayout.RESIZE_MODE_FILL; else -> AspectRatioFrameLayout.RESIZE_MODE_FIT } }

@OptIn(UnstableApi::class)
fun pictureChoices(): List<TrackChoice> = listOf(
    "Fit" to AspectRatioFrameLayout.RESIZE_MODE_FIT, "Fill the screen (crop)" to AspectRatioFrameLayout.RESIZE_MODE_ZOOM, "Stretch" to AspectRatioFrameLayout.RESIZE_MODE_FILL,
).map { (l, m) -> TrackChoice(l, "", PlayerPrefs.resize == m) { PlayerPrefs.resize = m } }

fun speedChoices(player: ExoPlayer): List<TrackChoice> = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f).map { r ->
    TrackChoice(if (r == 1f) "Normal" else "${r}×", "", player.playbackParameters.speed == r) { player.setPlaybackSpeed(r) }
}

/** Phones: drag up/down on the left half for brightness, on the right half for volume. */
class SwipeLevel { var kind by mutableStateOf<String?>(null); var level by mutableFloatStateOf(0f) }

/** [onMiddle]: a drag up/down in the middle third instead (the distance; live TV changes the channel with it, as BobTV). */
fun Modifier.swipeLevels(ctx: Context, state: SwipeLevel, enabled: Boolean, onMiddle: ((Float) -> Unit)? = null): Modifier = if (!enabled) this else pointerInput(Unit) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
    val win = (ctx as? Activity)?.window
    var middle = false
    var moved = 0f
    detectVerticalDragGestures(
        onDragStart = { o ->
            middle = onMiddle != null && o.x > size.width / 3 && o.x < size.width * 2 / 3
            moved = 0f
            if (middle) return@detectVerticalDragGestures
            val vol = o.x > size.width / 2
            state.level = if (vol) am.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / max
            else win?.attributes?.screenBrightness?.takeIf { it >= 0 }
                ?: (android.provider.Settings.System.getInt(ctx.contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS, 128) / 255f)
            state.kind = if (vol) "volume" else "brightness"
        },
        onDragEnd = { state.kind = null; if (middle) onMiddle?.invoke(moved) }, onDragCancel = { state.kind = null },
    ) { change, dy ->
        change.consume()
        if (middle) { moved += dy; return@detectVerticalDragGestures }
        state.level = (state.level - dy / (size.height * 0.7f)).coerceIn(0f, 1f)
        if (state.kind == "volume") am.setStreamVolume(AudioManager.STREAM_MUSIC, (state.level * max).roundToInt(), 0)
        else win?.let { w -> w.attributes = w.attributes.apply { screenBrightness = state.level.coerceAtLeast(0.02f) } }
    }
}

@Composable
fun BoxScope.SwipeLevelBar(state: SwipeLevel) {
    val kind = state.kind ?: return
    Row(
        Modifier.align(Alignment.Center).clip(RoundedCornerShape(50)).background(K.surface.copy(alpha = 0.9f)).padding(horizontal = 18.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(if (kind == "volume") Icons.AutoMirrored.Rounded.VolumeUp else Icons.Rounded.BrightnessMedium, kind, tint = androidx.compose.ui.graphics.Color.White)
        Box(Modifier.width(160.dp).height(6.dp).clip(RoundedCornerShape(3.dp)).background(K.surface2)) {
            Box(Modifier.fillMaxWidth(state.level).fillMaxHeight().background(K.text))
        }
        Text("${(state.level * 100).roundToInt()}%", color = K.text, fontSize = 14.sp)
    }
}

private val B2T = mapOf("ger" to "deu", "fre" to "fra", "chi" to "zho", "cze" to "ces", "dut" to "nld", "gre" to "ell", "per" to "fas", "rum" to "ron",
    "alb" to "sqi", "arm" to "hye", "baq" to "eus", "bur" to "mya", "geo" to "kat", "ice" to "isl", "mac" to "mkd", "may" to "msa", "slo" to "slk",
    "wel" to "cym", "pob" to "pt", "scc" to "srp", "scr" to "hrv", "iw" to "he")
/** One key per language for any spelling: 'he', 'heb', 'iw', 'he-IL', 'Hebrew' → "hebrew" (a full name isn't a code,
 *  so Locale passes it through and it meets the code's own display name). */
fun langKey(code: String?): String? = code?.takeIf { it.isNotBlank() && it != "und" }?.let { langName(it.split('-', '_')[0]).lowercase() }
fun langName(code: String?): String {
    if (code.isNullOrBlank() || code == "und") return "Unknown"
    val c = code.lowercase()
    val n = Locale(B2T[c] ?: c).getDisplayLanguage(Locale.ENGLISH)
    return n.ifBlank { code }
}
fun sameLang(a: String?, b: String?) = langKey(a)?.let { it == langKey(b) } ?: false

data class TrackChoice(val label: String, val detail: String, val selected: Boolean, val icon: androidx.compose.ui.graphics.vector.ImageVector? = null, val apply: () -> Unit)

/** Audio / text tracks the player knows about (embedded, HLS renditions, side-loaded subtitles). */
@OptIn(UnstableApi::class)
fun trackChoices(player: ExoPlayer, type: Int): List<TrackChoice> = player.currentTracks.groups.filter { it.type == type }.flatMap { g ->
    (0 until g.length).filter { g.isTrackSupported(it) }.map { i ->
        val f = g.getTrackFormat(i)
        TrackChoice(
            f.label ?: langName(f.language), listOfNotNull(f.language?.let(::langName).takeIf { f.label != null }, f.codecs ?: f.sampleMimeType?.substringAfter('/'), f.channelCount.takeIf { it > 0 }?.let { "${it}ch" }).joinToString(" · "),
            g.isTrackSelected(i),
        ) {
            player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
                .setTrackTypeDisabled(type, false)
                .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, i)).build()
        }
    }
}

/** The video's own text track to time an addon file against: another language than the file's (English first), not forced. */
fun referenceText(player: ExoPlayer, lang: String): Pair<androidx.media3.common.TrackGroup, Int>? =
    player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }.flatMap { g -> (0 until g.length).filter { g.isTrackSupported(it) }.map { g to it } }
        .filter { (g, i) -> val f = g.getTrackFormat(i); (f.selectionFlags and C.SELECTION_FLAG_FORCED) == 0 && !sameLang(f.language, lang) }
        .sortedBy { (g, i) -> if (sameLang(g.getTrackFormat(i).language, "eng")) 0 else 1 }
        .firstOrNull()?.let { (g, i) -> g.mediaTrackGroup to i }

fun disableText(player: ExoPlayer) {
    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
}

/** A list in a dialog; works with the remote (the selected item, else the first, focused) and with touch. */
@Composable
fun PickerDialog(title: String, sections: List<Pair<String?, List<TrackChoice>>>, onDismiss: () -> Unit) {
    val first = remember { FocusRequester() }
    val flat: List<Any> = sections.flatMap { (h, l) -> if (l.isEmpty()) emptyList() else listOfNotNull(h) + l }
    val at = flat.indexOfFirst { it is TrackChoice && it.selected }.takeIf { it >= 0 } ?: flat.indexOfFirst { it is TrackChoice }
    val list = rememberLazyListState((at - 2).coerceAtLeast(0))
    Sheet(onDismiss) { close ->
        Text(title, fontWeight = FontWeight.SemiBold, fontSize = 21.sp, color = K.text, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 14.dp, end = 14.dp, bottom = 12.dp))
        LazyColumn(state = list, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            itemsIndexed(flat) { idx, e ->
                if (e is String) { Text(e, Modifier.padding(start = 14.dp, top = 14.dp, bottom = 4.dp), color = K.dim, fontSize = 13.sp, fontWeight = FontWeight.Medium); return@itemsIndexed }
                val c = e as TrackChoice
                Line({ c.apply(); close() }, if (idx == at) Modifier.focusRequester(first) else Modifier) { fg, dim ->
                    if (c.icon != null) Icon(c.icon, null, Modifier.size(22.dp), tint = fg)
                    Column(Modifier.weight(1f)) {
                        Text(c.label, color = fg, fontSize = 16.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        if (c.detail.isNotBlank()) Text(c.detail, color = dim, fontSize = 13.sp, lineHeight = 17.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    if (c.selected) Icon(Icons.Rounded.Check, null, Modifier.size(22.dp), tint = fg)
                }
            }
        }
    }
    // Again when the list changes under it (a guide that has just loaded): the remote goes to what is on now.
    LaunchedEffect(flat.size) { list.scrollToItem((at - 2).coerceAtLeast(0)); kotlinx.coroutines.delay(80); runCatching { first.requestFocus() } }
}

/** Phone, leaving a player: the screen turns upright first (seamless, the same picture), then the page under it comes
 *  back already upright, so it never lays out sideways and turns again. */
fun leavePlayer(nav: androidx.navigation.NavHostController, tv: Boolean) {
    val act = nav.context.findActivity()
    if (!tv && act != null) turnNow(act, false)
    nav.popBackStack()
}

fun Context.findActivity(): Activity? {
    var c: Context? = this
    while (c is android.content.ContextWrapper) { if (c is Activity) return c; c = c.baseContext }
    return null
}

/** Turn the screen without the system's rotating animation: seamless (the app's next frame simply is the turned one),
 *  falling back to a crossfade where seamless isn't possible; the normal rotation animation comes back afterwards. */
fun turnNow(act: Activity, landscape: Boolean) {
    if (act is com.kolnoa.app.PlayerActivity) return // (landscape by its manifest; it never turns, it just closes)
    val want = if (landscape) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
    if (act.requestedOrientation == want) return
    val w = act.window
    val had = w.attributes.flags and WindowManager.LayoutParams.FLAG_FULLSCREEN != 0
    w.attributes = w.attributes.apply { // (one window change: each one costs a relayout)
        rotationAnimation = WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT
        flags = flags or WindowManager.LayoutParams.FLAG_FULLSCREEN // (rotationAnimation only counts on full-screen windows)
    }
    act.requestedOrientation = want
    w.decorView.postDelayed({
        w.attributes = w.attributes.apply { rotationAnimation = WindowManager.LayoutParams.ROTATION_ANIMATION_ROTATE }
        if (!had) w.clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN)
    }, 900)
}
