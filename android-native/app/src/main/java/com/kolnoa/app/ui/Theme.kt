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
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

object K {
    val bg = Color(0xFF0C0B14)
    val surface = Color(0xFF16141F)
    val surface2 = Color(0xFF211E2E)
    val line = Color(0xFF2E2A40)
    val accent = Color(0xFF8B5CF6)
    val accent2 = Color(0xFFA78BFA)
    val text = Color(0xFFF4F2FA)
    val muted = Color(0xFF9C97B5)
    val live = Color(0xFFE5484D)
}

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
            t.copy(titleLarge = t.titleLarge.copy(fontSize = 22.sp), headlineMedium = t.headlineMedium.copy(fontSize = 28.sp))
        },
        content = content,
    )
}

/** The remote's focus has to be obvious from across the room: accent ring + a little lift. */
fun Modifier.focusRing(interaction: MutableInteractionSource, shape: Shape = RoundedCornerShape(12.dp), lift: Float = 1.06f): Modifier = composed {
    val focused by interaction.collectIsFocusedAsState()
    this.scale(if (focused) lift else 1f).border(if (focused) 3.dp else 0.dp, if (focused) Color.White else Color.Transparent, shape)
}

@Composable
fun rememberInteraction() = remember { MutableInteractionSource() }
