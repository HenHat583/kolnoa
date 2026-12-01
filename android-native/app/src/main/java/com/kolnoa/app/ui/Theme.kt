package com.kolnoa.app.ui

import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import androidx.compose.foundation.border
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import com.kolnoa.app.R
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Neutral darks, one calm accent for selection and progress; the main action is white, as on every big-screen UI. */
object K {
    val bg = Color(0xFF0B0B0E)
    val surface = Color(0xFF141418)
    val surface2 = Color(0xFF1F1F26)
    val line = Color(0xFF2C2C35)
    val accent = Color(0xFF8F7CF0)
    val accent2 = Color(0xFFB4A8F6)
    val text = Color(0xFFF2F2F5)
    val muted = Color(0xFF9D9DAA)
    val live = Color(0xFFE5484D)
    val star = Color(0xFFF5C451)
}

/** Rubik (Latin + Hebrew), the same family as the desktop app; built by tools/android-fonts.py. */
val Rubik = FontFamily(
    Font(R.font.rubik_regular, FontWeight.Normal), Font(R.font.rubik_medium, FontWeight.Medium),
    Font(R.font.rubik_semibold, FontWeight.SemiBold), Font(R.font.rubik_bold, FontWeight.Bold),
)

/** Strong ease-out for entrances and focus; strong ease-in-out for things moving on screen (same curves as the desktop app). */
val EaseOutStrong = androidx.compose.animation.core.CubicBezierEasing(0.23f, 1f, 0.32f, 1f)
val EaseInOutStrong = androidx.compose.animation.core.CubicBezierEasing(0.77f, 0f, 0.175f, 1f)

/** True on Android TV / Google TV: remote control, 10-foot layout. */
val LocalTv = staticCompositionLocalOf { false }
fun isTv(ctx: Context) = (ctx.getSystemService(Context.UI_MODE_SERVICE) as UiModeManager).currentModeType == Configuration.UI_MODE_TYPE_TELEVISION

@Composable
fun KolnoaTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = K.accent, onPrimary = Color.White, secondary = K.accent2, background = K.bg, onBackground = K.text,
            surface = K.surface, onSurface = K.text, surfaceVariant = K.surface2, onSurfaceVariant = K.muted, outline = K.line,
            surfaceContainer = K.surface, surfaceContainerHigh = K.surface2, surfaceContainerHighest = K.surface2,
        ),
        typography = Typography().let { t ->
            fun TextStyle.r() = copy(fontFamily = Rubik)
            Typography(
                displayLarge = t.displayLarge.r(), displayMedium = t.displayMedium.r(), displaySmall = t.displaySmall.r(),
                headlineLarge = t.headlineLarge.r(), headlineMedium = t.headlineMedium.r().copy(fontSize = 28.sp), headlineSmall = t.headlineSmall.r(),
                titleLarge = t.titleLarge.r().copy(fontSize = 21.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.2).sp),
                titleMedium = t.titleMedium.r(), titleSmall = t.titleSmall.r(),
                bodyLarge = t.bodyLarge.r().copy(letterSpacing = 0.sp), bodyMedium = t.bodyMedium.r(), bodySmall = t.bodySmall.r(),
                labelLarge = t.labelLarge.r(), labelMedium = t.labelMedium.r(), labelSmall = t.labelSmall.r(),
            )
        },
        content = content,
    )
}

/** The remote's focus has to be obvious from across the room: a white ring and a springy lift. */
fun Modifier.focusRing(interaction: MutableInteractionSource, shape: Shape = RoundedCornerShape(12.dp), lift: Float = 1.06f): Modifier = composed {
    val focused by interaction.collectIsFocusedAsState()
    val s by animateFloatAsState(if (focused) lift else 1f, spring(dampingRatio = 0.75f, stiffness = 500f), label = "lift")
    this.graphicsLayer { scaleX = s; scaleY = s }.border(if (focused) 2.5.dp else 0.dp, if (focused) Color.White else Color.Transparent, shape)
}

@Composable
fun rememberInteraction() = remember { MutableInteractionSource() }
