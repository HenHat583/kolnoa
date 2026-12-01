package com.kolnoa.app.ui.screens

import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.graphics.Color as AColor
import android.graphics.Typeface
import android.net.Uri
import android.view.ViewGroup
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.BrightnessMedium
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.ui.input.pointer.pointerInput
import android.media.AudioManager
import android.view.WindowManager
import kotlin.math.roundToInt
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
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
import com.kolnoa.app.ui.K
import com.kolnoa.app.ui.LocalTv
import com.kolnoa.app.ui.focusRing
import com.kolnoa.app.ui.rememberInteraction
import java.util.Locale

@OptIn(UnstableApi::class)
object Players {
    fun create(ctx: Context): ExoPlayer = ExoPlayer.Builder(ctx)
        // Generous buffers: IPTV and debrid links stall less with more read-ahead.
        .setLoadControl(DefaultLoadControl.Builder().setBufferDurationsMs(20_000, 120_000, 2_500, 5_000).build())
        .build()

    fun source(ctx: Context, url: String, headers: Map<String, String>, subs: List<MediaItem.SubtitleConfiguration> = emptyList()): MediaSource {
        val http = OkHttpDataSource.Factory(Http.client).setDefaultRequestProperties(headers)
        val item = MediaItem.Builder().setUri(url).setSubtitleConfigurations(subs)
            .apply { if (Regex("\\.m3u8($|\\?)").containsMatchIn(url)) setMimeType(MimeTypes.APPLICATION_M3U8) }
            .build()
        return DefaultMediaSourceFactory(DefaultDataSource.Factory(ctx, http)).createMediaSource(item)
    }

    fun subtitle(url: String, lang: String?, label: String) = MediaItem.SubtitleConfiguration.Builder(Uri.parse(url))
        .setMimeType(MimeTypes.APPLICATION_SUBRIP).setLanguage(lang).setLabel(label).setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build()
}

/** ExoPlayer's surface + subtitle renderer; controls are drawn in Compose on top. */
@OptIn(UnstableApi::class)
@Composable
fun VideoSurface(player: ExoPlayer, modifier: Modifier = Modifier, subtitleScale: Float = 1f, resize: Int = PlayerPrefs.resize, raised: Boolean = false) {
    AndroidView(
        factory = { ctx ->
            PlayerView(ctx).apply {
                useController = false
                isFocusable = false
                descendantFocusability = ViewGroup.FOCUS_BLOCK_DESCENDANTS
                setShutterBackgroundColor(AColor.BLACK)
                setBackgroundColor(AColor.BLACK)
                resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                keepScreenOn = true
                subtitleView?.setStyle(CaptionStyleCompat(AColor.WHITE, AColor.TRANSPARENT, AColor.TRANSPARENT, CaptionStyleCompat.EDGE_TYPE_OUTLINE, AColor.BLACK, Typeface.DEFAULT_BOLD))
                subtitleView?.setFractionalTextSize(0.0533f * subtitleScale)
                this.player = player
            }
        },
        // Subtitles sit above the seek bar and buttons while the controls are up.
        update = { it.player = player; it.resizeMode = resize; it.subtitleView?.setBottomPaddingFraction(if (raised) 0.24f else SubtitleView.DEFAULT_BOTTOM_PADDING_FRACTION) },
        modifier = modifier,
    )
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
        c?.hide(WindowInsetsCompat.Type.systemBars())
        c?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (!tv) act?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        onDispose {
            w?.let { it.attributes = it.attributes.apply { screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE } } // undo swipe brightness
            c?.show(WindowInsetsCompat.Type.systemBars())
            if (!tv) act?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        }
    }
}

/** Choices that outlive one player: the picture mode applies to every video until changed. */
object PlayerPrefs {
    var bingeGroup: String? = null // the next episode prefers a stream from the same binge group (same addon / release)
    var resize by mutableIntStateOf(AspectRatioFrameLayout.RESIZE_MODE_FIT)
}

@OptIn(UnstableApi::class)
fun pictureChoices(): List<TrackChoice> = listOf(
    "Fit" to AspectRatioFrameLayout.RESIZE_MODE_FIT, "Fill the screen (crop)" to AspectRatioFrameLayout.RESIZE_MODE_ZOOM, "Stretch" to AspectRatioFrameLayout.RESIZE_MODE_FILL,
).map { (l, m) -> TrackChoice(l, "", PlayerPrefs.resize == m) { PlayerPrefs.resize = m } }

fun speedChoices(player: ExoPlayer): List<TrackChoice> = listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f).map { r ->
    TrackChoice(if (r == 1f) "Normal" else "${r}×", "", player.playbackParameters.speed == r) { player.setPlaybackSpeed(r) }
}

/** Phones: drag up/down on the left half for brightness, on the right half for volume. */
class SwipeLevel { var kind by mutableStateOf<String?>(null); var level by mutableFloatStateOf(0f) }

fun Modifier.swipeLevels(ctx: Context, state: SwipeLevel, enabled: Boolean): Modifier = if (!enabled) this else pointerInput(Unit) {
    val am = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC).coerceAtLeast(1)
    val win = (ctx as? Activity)?.window
    detectVerticalDragGestures(
        onDragStart = { o ->
            val vol = o.x > size.width / 2
            state.level = if (vol) am.getStreamVolume(AudioManager.STREAM_MUSIC).toFloat() / max
            else win?.attributes?.screenBrightness?.takeIf { it >= 0 }
                ?: (android.provider.Settings.System.getInt(ctx.contentResolver, android.provider.Settings.System.SCREEN_BRIGHTNESS, 128) / 255f)
            state.kind = if (vol) "volume" else "brightness"
        },
        onDragEnd = { state.kind = null }, onDragCancel = { state.kind = null },
    ) { change, dy ->
        change.consume()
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
        Icon(if (kind == "volume") Icons.AutoMirrored.Filled.VolumeUp else Icons.Filled.BrightnessMedium, kind, tint = androidx.compose.ui.graphics.Color.White)
        Box(Modifier.width(160.dp).height(6.dp).clip(RoundedCornerShape(3.dp)).background(K.surface2)) {
            Box(Modifier.fillMaxWidth(state.level).fillMaxHeight().background(K.accent))
        }
        Text("${(state.level * 100).roundToInt()}%", color = K.text, fontSize = 14.sp)
    }
}

private val B2T = mapOf("ger" to "deu", "fre" to "fra", "chi" to "zho", "cze" to "ces", "dut" to "nld", "gre" to "ell", "per" to "fas", "rum" to "ron",
    "alb" to "sqi", "arm" to "hye", "baq" to "eus", "bur" to "mya", "geo" to "kat", "ice" to "isl", "mac" to "mkd", "may" to "msa", "slo" to "slk",
    "wel" to "cym", "pob" to "pt", "scc" to "srp", "scr" to "hrv", "iw" to "he")
fun langName(code: String?): String {
    if (code.isNullOrBlank() || code == "und") return "Unknown"
    val c = code.lowercase()
    val n = Locale(B2T[c] ?: c).getDisplayLanguage(Locale.ENGLISH)
    return n.ifBlank { code }
}
fun sameLang(a: String?, b: String?) = !a.isNullOrBlank() && !b.isNullOrBlank() && langName(a) == langName(b)

data class TrackChoice(val label: String, val detail: String, val selected: Boolean, val apply: () -> Unit)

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

fun disableText(player: ExoPlayer) {
    player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
}

/** A list in a dialog; works with the remote (the selected item, else the first, focused) and with touch. */
@Composable
fun PickerDialog(title: String, sections: List<Pair<String?, List<TrackChoice>>>, onDismiss: () -> Unit) {
    val first = remember { FocusRequester() }
    Dialog(onDismissRequest = onDismiss) {
        Column(Modifier.widthIn(max = 520.dp).heightIn(max = 560.dp).clip(RoundedCornerShape(16.dp)).background(K.surface).padding(16.dp)) {
            Text(title, fontWeight = FontWeight.Bold, fontSize = 20.sp, color = K.text, modifier = Modifier.padding(bottom = 8.dp))
            val flat: List<Any> = sections.flatMap { (h, l) -> if (l.isEmpty()) emptyList() else listOfNotNull(h) + l }
            val firstChoice = flat.indexOfFirst { it is TrackChoice && it.selected }.takeIf { it >= 0 } ?: flat.indexOfFirst { it is TrackChoice }
            LazyColumn(state = rememberLazyListState((firstChoice - 2).coerceAtLeast(0)), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                itemsIndexed(flat) { idx, e ->
                    if (e is String) { Text(e.uppercase(), color = K.muted, fontSize = 12.sp, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp)); return@itemsIndexed }
                    val c = e as TrackChoice
                    val i = rememberInteraction()
                    Column(
                        Modifier.fillMaxWidth().then(if (idx == firstChoice) Modifier.focusRequester(first) else Modifier)
                            .focusRing(i, RoundedCornerShape(10.dp), 1.02f).clip(RoundedCornerShape(10.dp))
                            .background(if (c.selected) K.accent else androidx.compose.ui.graphics.Color.Transparent)
                            .clickable(interactionSource = i, indication = null) { c.apply(); onDismiss() }.padding(horizontal = 12.dp, vertical = 9.dp),
                    ) {
                        Text(c.label, color = K.text, fontWeight = FontWeight.SemiBold)
                        if (c.detail.isNotBlank()) Text(c.detail, color = if (c.selected) K.text else K.muted, fontSize = 12.sp, maxLines = 2)
                    }
                }
            }
        }
    }
    LaunchedEffect(Unit) { kotlinx.coroutines.delay(80); runCatching { first.requestFocus() } }
}
