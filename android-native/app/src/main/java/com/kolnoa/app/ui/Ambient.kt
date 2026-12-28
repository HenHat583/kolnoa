package com.kolnoa.app.ui

import android.provider.Settings
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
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
import androidx.compose.ui.graphics.asImageBitmap
import coil3.imageLoader
import coil3.request.SuccessResult
import coil3.size.Precision
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.delay

/**
 * Room light: the artwork the user is on (focused poster, featured title) tints the whole screen behind the UI.
 * Screens point it at art with [Ambient.art].
 */
object Ambient { var art by mutableStateOf<String?>(null) }

/** The art as light: a tiny copy, blurred once on the CPU and stretched over the screen, strongest at the top. Nothing here
 *  moves on its own. Off ([on]) on the pages that have no artwork. */
@Composable
fun AmbientLight(on: Boolean = true, modifier: Modifier = Modifier) {
    val ctx = LocalContext.current
    var light by remember { mutableStateOf<ImageBitmap?>(null) }
    val target = Ambient.art
    LaunchedEffect(target) {
        delay(180) // sweeping along a row moves focus several times a second: let it settle before the light moves
        val req = ImageRequest.Builder(ctx).data(target ?: return@LaunchedEffect).size(40, 24).precision(Precision.EXACT).allowHardware(false).build()
        val img = (ctx.imageLoader.execute(req) as? SuccessResult)?.image ?: return@LaunchedEffect
        light = withContext(Dispatchers.Default) { runCatching { soften(img.toBitmap()) }.getOrNull() }?.asImageBitmap() ?: return@LaunchedEffect
    }
    Box(modifier.fillMaxSize()) {
        Crossfade(light.takeIf { on }, animationSpec = tween(1100, easing = EaseOutStrong), label = "ambient") { b ->
            if (b != null) Image(b, null, Modifier.fillMaxSize().graphicsLayer { alpha = 0.42f }, contentScale = ContentScale.Crop, filterQuality = FilterQuality.Low)
        }
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to K.bg.copy(alpha = 0.2f), 0.45f to K.bg.copy(alpha = 0.62f), 0.85f to K.bg)))
    }
}

/**
 * True where continuous motion should stop: system animations off, or a weak device (32-bit only or low on RAM, like
 * many operator TV boxes), where a drifting backdrop redraws the screen faster than it can keep up.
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

enum class Ink { Fine, Dark, Mixed }
/** Whether a logo on a transparent ground can be seen on a dark tile: [Ink.Dark] is all dark (shown in white instead), [Ink.Mixed]
 *  partly (it gets a light tile). The same rule as inkOf in client/src/lib/ambient.js. */
fun inkOf(src: Bitmap): Ink = runCatching {
    val b = Bitmap.createScaledBitmap(src, 48, 24, true)
    val px = IntArray(48 * 24).also { b.getPixels(it, 0, 48, 0, 0, 48, 24) }
    var n = 0f; var dark = 0; var bright = 0f
    for (p in px) {
        val a = (p ushr 24) / 255f
        val l = 0.2126f * ((p shr 16) and 255) + 0.7152f * ((p shr 8) and 255) + 0.0722f * (p and 255)
        n += a
        if (l > 100) bright += a else if (a > 0.5f && l < 60) dark++
    }
    if (n == 0f || n > px.size * 0.8f) Ink.Fine // a picture with a ground of its own
    else if (bright / n < 0.03f && dark / n > 0.5f) Ink.Dark else if (dark / n > 0.3f) Ink.Mixed else Ink.Fine
}.getOrDefault(Ink.Fine)
