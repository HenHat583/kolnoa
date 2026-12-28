package com.kolnoa.app.ui

import android.provider.Settings
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.withFrameMillis
import kotlin.math.PI
import kotlin.math.sin
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.asImageBitmap
import coil3.imageLoader
import coil3.request.SuccessResult
import coil3.size.Precision
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.delay

/**
 * Room light: the artwork the user is on (focused poster, featured title) tints the whole screen behind the UI,
 * and its colour lights focus glows. Screens point it at art with [Ambient.art]; a plain colour with [Ambient.glow].
 */
object Ambient {
    var art by mutableStateOf<String?>(null)
    var glow by mutableStateOf(K.accent)
}

/** The art blurred into light, a slow beam of light in its colour, and dust drifting up through it. */
@Composable
fun AmbientLight(modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    // Sweeping along a row moves focus several times a second: let it settle before the light moves.
    var shown by remember { mutableStateOf<String?>(null) }
    val target = Ambient.art
    LaunchedEffect(target) { delay(180); shown = target }
    val glow by animateColorAsState(Ambient.glow, tween(1200), label = "glow")
    // The beam and the dust move only on a TV: on a phone (battery) and with system animations off, the light stays still.
    val still = !LocalTv.current || calmMotion()
    // The art as light: a tiny copy, blurred once on the CPU and stretched over the screen. No per-frame blur, so it's
    // as cheap on a TV stick as a plain image.
    var light by remember { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(shown) {
        val url = shown ?: return@LaunchedEffect
        val req = ImageRequest.Builder(ctx).data(url).size(40, 24).precision(Precision.EXACT).allowHardware(false).build()
        val img = (ctx.imageLoader.execute(req) as? SuccessResult)?.image ?: return@LaunchedEffect
        val soft = withContext(Dispatchers.Default) { runCatching { soften(img.toBitmap()) }.getOrNull() } ?: return@LaunchedEffect
        glowOf(soft)?.let { Ambient.glow = it }
        light = soft.asImageBitmap()
    }
    Box(modifier.fillMaxSize()) {
        Crossfade(light, animationSpec = tween(1300, easing = EaseOutStrong), label = "ambient") { b ->
            if (b != null) Image(b, null, Modifier.fillMaxSize().graphicsLayer { alpha = 0.6f }, contentScale = ContentScale.Crop, filterQuality = FilterQuality.Low)
        }
        Box(Modifier.fillMaxSize().background(Brush.radialGradient(0f to K.bg.copy(alpha = 0f), 0.6f to K.bg.copy(alpha = 0.45f), 1f to K.bg.copy(alpha = 0.9f), center = Offset.Unspecified, radius = Float.POSITIVE_INFINITY)))
        if (still) Beam(glow, 0f) else {
            // Slow motion doesn't need 60 frames a second: a 30 Hz clock halves the cost on TV sticks.
            val clock = remember { mutableFloatStateOf(0f) }
            LaunchedEffect(Unit) {
                val start = withFrameMillis { it }
                while (true) { delay(33); withFrameMillis { clock.floatValue = (it - start) / 1000f } }
            }
            Beam(glow) { 0.5f + 4.5f * sin(clock.floatValue * 2f * PI.toFloat() / 32f) }
            Motes(glow) { clock.floatValue }
        }
    }
}

/**
 * True where continuous motion should stop: system animations off, or a weak device (32-bit only or low on RAM, like
 * many operator TV boxes), where the dust and the drifting backdrop redraw the screen faster than it can keep up.
 */
@Composable
fun calmMotion(): Boolean {
    val ctx = LocalContext.current
    return remember {
        val am = ctx.getSystemService(android.app.ActivityManager::class.java)
        // Tests: `adb shell setprop debug.kolnoa.motion full|calm` overrides the guess (emulators report 192 MB: calm).
        val forced = runCatching { Class.forName("android.os.SystemProperties").getMethod("get", String::class.java).invoke(null, "debug.kolnoa.motion") as String }.getOrDefault("")
        if (forced == "full") return@remember false
        if (forced == "calm") return@remember true
        Settings.Global.getFloat(ctx.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f ||
            android.os.Build.SUPPORTED_64_BIT_ABIS.isEmpty() || am.isLowRamDevice || am.memoryClass <= 192
    }
}

@Composable
private fun Beam(glow: Color, angle: Float) = Beam(glow) { angle }

/**
 * A projector's cone of light from the top left. The cone's soft sides come from a sweep gradient around its apex;
 * it fades out along its length through a second gradient applied to the same offscreen layer. The sway is a layer
 * rotation, so the cone is drawn once and only turned each frame.
 */
@Composable
private fun Beam(glow: Color, angle: () -> Float) = Canvas(Modifier.fillMaxSize().graphicsLayer {
    compositingStrategy = CompositingStrategy.Offscreen
    rotationZ = angle()
    transformOrigin = TransformOrigin(0.26f, 0f)
}) {
    val apex = Offset(size.width * 0.26f, -size.height * 0.08f)
    val mid = 76f // degrees clockwise from "right": down, leaning right
    fun at(deg: Float) = ((mid + deg) / 360f)
    val a = 0.16f
    drawRect(Brush.sweepGradient(
        at(-20f) to Color.Transparent, at(-7f) to glow.copy(alpha = a), at(7f) to glow.copy(alpha = a), at(20f) to Color.Transparent,
        center = apex,
    ))
    drawRect(Brush.verticalGradient(0f to Color.Black, 0.95f to Color.Transparent), blendMode = BlendMode.DstIn)
}

private class Mote(val x: Float, val period: Float, val offset: Float, val r: Float, val drift: Float)
private val MOTES = List(14) { i -> Mote(((i * 41 + 7) % 100) / 100f, 22f + (i * 7) % 16, (i * 3.7f) % 30f, 1.2f + (i % 3) * 0.5f, ((i % 5) - 2) * 0.03f) }

/** Dust rising through the light. Only this layer's draw reads the clock: nothing recomposes, nothing else redraws. */
@Composable
private fun Motes(glow: Color, time: () -> Float) = Canvas(Modifier.fillMaxSize().graphicsLayer()) {
    val t = time()
    for (m in MOTES) {
        val p = ((t + m.offset) / m.period) % 1f
        val a = when { p < 0.12f -> p / 0.12f; p > 0.8f -> (1f - p) / 0.2f * 0.6f; else -> 1f - (p - 0.12f) * 0.6f } * 0.5f
        val c = Offset(size.width * (m.x + m.drift * p), size.height * (1.02f - p * 1.1f))
        val r = m.r.dp.toPx()
        drawCircle(Brush.radialGradient(listOf(glow.copy(alpha = a * 0.45f), Color.Transparent), c, r * 4f), r * 4f, c)
        drawCircle(Color.White.copy(alpha = a * 0.9f), r * 0.8f, c)
    }
}

/** Two box-blur passes over a thumbnail (a few thousand pixels): stretched over the screen it reads as soft light. */
private fun soften(src: Bitmap): Bitmap {
    val w = src.width; val h = src.height
    var px = IntArray(w * h).also { src.getPixels(it, 0, w, 0, 0, w, h) }
    fun pass(from: IntArray, horizontal: Boolean, r: Int): IntArray {
        val out = IntArray(from.size)
        for (y in 0 until h) for (x in 0 until w) {
            var sr = 0; var sg = 0; var sb = 0; var n = 0
            for (k in -r..r) {
                val xx = if (horizontal) (x + k).coerceIn(0, w - 1) else x
                val yy = if (horizontal) y else (y + k).coerceIn(0, h - 1)
                val c = from[yy * w + xx]
                sr += (c shr 16) and 255; sg += (c shr 8) and 255; sb += c and 255; n++
            }
            out[y * w + x] = (0xFF shl 24) or ((sr / n) shl 16) or ((sg / n) shl 8) or (sb / n)
        }
        return out
    }
    repeat(2) { px = pass(pass(px, true, 3), false, 3) }
    return Bitmap.createBitmap(px, w, h, Bitmap.Config.ARGB_8888)
}

/** Average colour of the art (coloured pixels count more than greys), lifted so it reads as light, not mud. */
private fun glowOf(b: Bitmap): Color? = runCatching {
    var r = 0.0; var g = 0.0; var bl = 0.0; var n = 0.0
    for (y in 0 until b.height step 2) for (x in 0 until b.width step 2) {
        val p = b.getPixel(x, y)
        val pr = (p shr 16) and 255; val pg = (p shr 8) and 255; val pb = p and 255
        val w = (maxOf(pr, pg, pb) - minOf(pr, pg, pb) + 8).toDouble()
        r += pr * w; g += pg * w; bl += pb * w; n += w
    }
    val hsv = FloatArray(3)
    android.graphics.Color.RGBToHSV((r / n).toInt(), (g / n).toInt(), (bl / n).toInt(), hsv)
    if (hsv[1] < 0.08f) Color(0xFFAAAABE)
    else Color(android.graphics.Color.HSVToColor(floatArrayOf(hsv[0], (hsv[1] * 1.35f).coerceIn(0.35f, 0.9f), 0.92f)))
}.getOrNull()
