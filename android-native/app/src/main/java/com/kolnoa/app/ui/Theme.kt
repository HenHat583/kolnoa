package com.kolnoa.app.ui

import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.FocusRequester
import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Outline
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kolnoa.app.R

/**
 * "House lights": a dark room, warm light on what matters. No brand colour: the artwork brings the colour. Being on
 * something is a fill of warm white (with [ink] on it), being live is red, a rating's star is yellow; nothing else is coloured.
 * The same tokens as client/src/styles.css.
 */
object K {
    val bg = Color(0xFF0A0B0E)
    val surface = Color(0xFF15171C)
    val surface2 = Color(0xFF1D2026)
    val fill = Color(0x17F0EEE8)
    val fill2 = Color(0x29F0EEE8)
    val line = Color(0x1AF0EEE8)
    val text = Color(0xFFF5F1E8)
    val soft = Color(0xFFD5D3CE)
    val muted = Color(0xFFB2B4BB)
    val dim = Color(0xFF9298A3)
    val ink = Color(0xFF111318)
    val live = Color(0xFFFF5F57)
    val liveFill = Color(0xFFD8362F)
    val star = Color(0xFFEBC76B)
    val danger = Color(0xFFFF8A84)
    val ok = Color(0xFF8FD6A4)
    /** A surface over a playing picture. */
    val glass = Color(0xF0121419)
    /** The light tile a dark logo needs to be seen on. */
    val plate = Color(0xFFD9D6CD)
}

/** Google Sans (Latin + Hebrew), the same family as the desktop app; built by tools/android-fonts.py. */
val Sans = FontFamily(
    Font(R.font.google_sans_regular, FontWeight.Normal), Font(R.font.google_sans_medium, FontWeight.Medium),
    Font(R.font.google_sans_semibold, FontWeight.SemiBold), Font(R.font.google_sans_bold, FontWeight.Bold),
)

/** Fades use curves; things that move use the springs below, so a change of mind mid-way keeps its speed. */
val EaseOutStrong = CubicBezierEasing(0.23f, 1f, 0.32f, 1f)

/** The motion of the whole app, the same physical values as the desktop's: a press, a tile or a pill, a card or a page. */
object Motion {
    fun <T> fast() = spring<T>(dampingRatio = 0.82f, stiffness = 1400f)
    fun <T> std() = spring<T>(dampingRatio = 0.8f, stiffness = 480f)
    fun <T> slow() = spring<T>(dampingRatio = 0.88f, stiffness = 260f)
    /** The light that slides along the menu. */
    fun <T> pill() = spring<T>(dampingRatio = 0.9f, stiffness = 800f)
}

/** True on Android TV / Google TV: remote control, 10-foot layout. */
val LocalTv = staticCompositionLocalOf { false }
fun isTv(ctx: Context) = (ctx.getSystemService(Context.UI_MODE_SERVICE) as UiModeManager).currentModeType == Configuration.UI_MODE_TYPE_TELEVISION

@Composable
fun KolnoaTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = K.text, onPrimary = K.ink, primaryContainer = K.fill2, onPrimaryContainer = K.text, secondary = K.soft, onSecondary = K.ink,
            background = K.bg, onBackground = K.text, surface = K.surface, onSurface = K.text, surfaceVariant = K.surface2, onSurfaceVariant = K.muted,
            outline = Color(0x52F0EEE8), outlineVariant = K.line, error = K.danger,
            surfaceContainer = K.surface, surfaceContainerHigh = K.surface, surfaceContainerHighest = K.surface2,
        ),
        typography = Typography().let { t ->
            fun TextStyle.r() = copy(fontFamily = Sans, letterSpacing = 0.sp)
            Typography(
                displayLarge = t.displayLarge.r(), displayMedium = t.displayMedium.r(), displaySmall = t.displaySmall.r(),
                headlineLarge = t.headlineLarge.r(), headlineMedium = t.headlineMedium.r().copy(fontSize = 28.sp), headlineSmall = t.headlineSmall.r().copy(fontWeight = FontWeight.SemiBold),
                titleLarge = t.titleLarge.r().copy(fontSize = 20.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.2).sp),
                titleMedium = t.titleMedium.r(), titleSmall = t.titleSmall.r(),
                bodyLarge = t.bodyLarge.r(), bodyMedium = t.bodyMedium.r(), bodySmall = t.bodySmall.r(),
                labelLarge = t.labelLarge.r(), labelMedium = t.labelMedium.r(), labelSmall = t.labelSmall.r(),
            )
        },
        shapes = Shapes(extraSmall = RoundedCornerShape(14.dp)), // text fields
        content = content,
    )
}

/** What the remote was last on in a page: where it comes back to from the side menu. */
var lastOn: FocusRequester? = null
fun Modifier.comesBack(interaction: MutableInteractionSource) = composed {
    val here = remember { FocusRequester() }
    val on by interaction.collectIsFocusedAsState()
    LaunchedEffect(on) { if (on) lastOn = here }
    focusRequester(here)
}

/**
 * How a thing answers the remote and the finger: it comes a little closer when the remote is on it and gives under a press.
 * With [ring] a line of light is drawn just outside it (pictures, whose own colours must stay as they are); things that turn
 * white under the remote don't need one.
 */
fun Modifier.focusRing(interaction: MutableInteractionSource, shape: Shape = RoundedCornerShape(12.dp), lift: Float = 1.045f, ring: Boolean = true): Modifier = composed {
    val focused by interaction.collectIsFocusedAsState()
    val pressed by interaction.collectIsPressedAsState()
    val s = animateFloatAsState(if (pressed) 0.965f else if (focused) lift else 1f, if (pressed) Motion.fast() else Motion.std(), label = "lift")
    val a = animateFloatAsState(if (focused && ring) 1f else 0f, tween(if (focused) 90 else 160), label = "ring")
    this.graphicsLayer { scaleX = s.value; scaleY = s.value }.drawWithContent {
        drawContent()
        if (a.value > 0f) {
            val w = 2.5.dp.toPx()
            val out = 3.5.dp.toPx() // the middle of the line, from the edge
            val r = when (val o = shape.createOutline(size, layoutDirection, this)) { is Outline.Rounded -> o.roundRect.topLeftCornerRadius.x; else -> 0f }
            drawRoundRect(K.text.copy(alpha = a.value), Offset(-out, -out), Size(size.width + 2 * out, size.height + 2 * out), CornerRadius(r + out), Stroke(w))
        }
    }
}

@Composable
fun rememberInteraction() = remember { MutableInteractionSource() }
