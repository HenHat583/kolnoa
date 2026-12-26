package com.kolnoa.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset

/** Pill button that works the same with a finger and with a remote. */
@Composable
fun KButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null,
    primary: Boolean = false, enabled: Boolean = true,
) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(50)
    val focused by i.collectIsFocusedAsState()
    val light = (primary || focused) && enabled // primary, and whatever the remote is on, turn white
    val glow by animateDpAsState(if (focused && enabled) 14.dp else 0.dp, tween(260, easing = EaseOutStrong), label = "btnGlow")
    Row(
        modifier
            .focusRing(i, shape, 1.04f)
            .shadow(glow, shape, ambientColor = Color.White, spotColor = Ambient.glow)
            .clip(shape)
            .background(if (light) K.text else Color.White.copy(alpha = 0.12f))
            .clickable(interactionSource = i, indication = null, enabled = enabled, onClick = onClick)
            .padding(horizontal = 20.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val fg = if (!enabled) K.muted else if (light) K.bg else Color.White
        if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint = fg)
        Text(text, color = fg, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
fun IconBtn(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, on: Boolean = false, size: Dp = 44.dp, tint: Color = Color.White) {
    val i = rememberInteraction()
    Box(
        modifier
            .size(size)
            .focusRing(i, CircleShape, 1.1f)
            .clip(CircleShape)
            .background(if (on) K.accent else Color.Transparent)
            .clickable(interactionSource = i, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, tint = tint, modifier = Modifier.size(size * 0.55f)) }
}

/** Poster (2:3) or landscape (16:9) tile with a title under it and an optional progress bar. */
/** Where the last poster pressed sits on screen: the preview card grows out of it. */
var lastTile: androidx.compose.ui.geometry.Rect? = null

@Composable
fun PosterCard(
    title: String?, image: String?, onClick: () -> Unit, width: Dp, landscape: Boolean = false, progress: Float? = null,
    modifier: Modifier = Modifier, onFocus: (() -> Unit)? = null, onRest: (() -> Unit)? = null,
) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(10.dp)
    val focused by i.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) { if (onFocus != null) onFocus() else Ambient.art = image } }
    // Resting on it for 3 s (the remote): its title starts loading in the background, ready for the card / player.
    LaunchedEffect(focused) { if (focused && onRest != null) { kotlinx.coroutines.delay(3000); onRest() } }
    var bounds by remember { mutableStateOf<androidx.compose.ui.geometry.Rect?>(null) }
    var broken by remember(image) { mutableStateOf(false) }
    // Picked up: the tile rises (focusRing), blooms underneath in the colour of the art, and one sweep of light crosses it.
    val bloom by animateDpAsState(if (focused) 26.dp else 0.dp, tween(340, easing = EaseOutStrong), label = "bloom")
    val glow by animateColorAsState(Ambient.glow, tween(900), label = "tileGlow")
    val sheen = remember { Animatable(0f) }
    LaunchedEffect(focused) { if (focused) { sheen.snapTo(0f); sheen.animateTo(1f, tween(850, delayMillis = 60, easing = EaseOutStrong)) } }
    Column(modifier.width(width)) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(if (landscape) 16f / 9f else 2f / 3f)
                .focusRing(i, shape)
                .shadow(bloom, shape, ambientColor = glow, spotColor = glow)
                .clip(shape)
                .background(Brush.radialGradient(listOf(Color(0xFF2A2A34), K.surface2)))
                .drawWithContent {
                    drawContent()
                    val p = sheen.value
                    if (focused && p > 0f && p < 1f) {
                        val x = size.width * (-0.6f + p * 2.2f)
                        drawRect(Brush.linearGradient(0f to Color.Transparent, 0.5f to Color.White.copy(alpha = 0.26f), 1f to Color.Transparent,
                            start = Offset(x - size.width * 0.32f, 0f), end = Offset(x + size.width * 0.32f, size.height * 0.35f)))
                    }
                }
                .onGloballyPositioned { bounds = it.boundsInWindow() }
                .clickable(interactionSource = i, indication = null) { lastTile = bounds; onClick() },
        ) {
            if (image != null && !broken) AsyncImage(image, title, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, onError = { broken = true })
            else Text(title.orEmpty(), Modifier.align(Alignment.Center).padding(10.dp), textAlign = TextAlign.Center, color = K.text, fontWeight = FontWeight.SemiBold)
            if (progress != null) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(4.dp).background(Color(0x66000000))) {
                Box(Modifier.fillMaxWidth(progress.coerceIn(0f, 1f)).height(4.dp).background(K.accent))
            }
        }
        if (title != null) Text(title, Modifier.padding(top = 8.dp), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
            color = if (focused) K.text else K.muted, fontWeight = if (focused) FontWeight.Medium else FontWeight.Normal)
    }
}

/** Grey placeholders in the shape of the row that's loading. */
@Composable
fun SkeletonRow(width: Dp, count: Int = 8, landscape: Boolean = false) {
    val t = rememberInfiniteTransition(label = "skeleton")
    val a by t.animateFloat(0.45f, 0.9f, infiniteRepeatable(tween(850), RepeatMode.Reverse), label = "pulse")
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.padding(vertical = 6.dp)) {
        repeat(count) {
            Column(Modifier.width(width)) {
                Box(Modifier.fillMaxWidth().aspectRatio(if (landscape) 16f / 9f else 2f / 3f).clip(RoundedCornerShape(10.dp)).background(K.surface2.copy(alpha = a)))
                Box(Modifier.padding(top = 9.dp).fillMaxWidth(0.7f).height(10.dp).clip(RoundedCornerShape(4.dp)).background(K.surface2.copy(alpha = a)))
            }
        }
    }
}

@Composable
fun Loading(label: String? = null, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        CircularProgressIndicator(color = K.text, strokeWidth = 3.dp)
        if (label != null) Text(label, color = K.muted)
    }
}

@Composable
fun Empty(title: String, body: String? = null, modifier: Modifier = Modifier, actions: @Composable RowScope.() -> Unit = {}) {
    Column(modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, style = MaterialTheme.typography.titleLarge, color = K.text)
        if (body != null) Text(body, color = K.muted, textAlign = TextAlign.Center)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), content = actions)
    }
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, kind: String? = null) = Row(modifier.padding(vertical = 8.dp), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
    Text(text, style = MaterialTheme.typography.titleLarge, color = K.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    if (kind != null) Text(kind, Modifier.padding(bottom = 2.dp), color = K.muted, fontSize = 13.sp, fontWeight = FontWeight.Medium)
}

/** Selectable chip (filters, groups, seasons). */
@Composable
fun Chip(text: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(50)
    Text(
        text,
        modifier
            .focusRing(i, shape, 1.05f)
            .clip(shape)
            .background(if (selected) K.text else Color.White.copy(alpha = 0.1f))
            .clickable(interactionSource = i, indication = null, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        color = if (selected) K.bg else Color.White, fontSize = 14.sp, maxLines = 1, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
    )
}

/** Room above and below a row for the focused tile's lift and bloom (a lazy row clips at its padding), without moving
 *  the layout: the row is measured `v` taller at each end and drawn over its neighbours there. Pair with `v` more
 *  vertical content padding. */
fun Modifier.bleed(v: Dp) = layout { m, c ->
    val px = v.roundToPx()
    val p = m.measure(if (c.hasBoundedHeight) c.copy(maxHeight = c.maxHeight + 2 * px) else c)
    layout(p.width, (p.height - 2 * px).coerceAtLeast(0)) { p.place(0, -px) }
}
