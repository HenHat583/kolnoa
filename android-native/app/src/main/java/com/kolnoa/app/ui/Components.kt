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
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage

/** Pill button that works the same with a finger and with a remote. */
@Composable
fun KButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null,
    primary: Boolean = false, enabled: Boolean = true,
) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(50)
    Row(
        modifier
            .focusRing(i, shape, 1.04f)
            .clip(shape)
            .background(if (primary) K.accent else K.surface2)
            .clickable(interactionSource = i, indication = null, enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint = Color.White)
        Text(text, color = if (enabled) Color.White else K.muted, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
fun IconBtn(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, on: Boolean = false, size: Dp = 44.dp) {
    val i = rememberInteraction()
    Box(
        modifier
            .size(size)
            .focusRing(i, CircleShape, 1.1f)
            .clip(CircleShape)
            .background(if (on) K.accent else Color.Transparent)
            .clickable(interactionSource = i, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, tint = Color.White, modifier = Modifier.size(size * 0.55f)) }
}

/** Poster (2:3) or landscape (16:9) tile with a title under it and an optional progress bar. */
@Composable
fun PosterCard(title: String?, image: String?, onClick: () -> Unit, width: Dp, landscape: Boolean = false, progress: Float? = null, modifier: Modifier = Modifier) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(10.dp)
    Column(modifier.width(width)) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(if (landscape) 16f / 9f else 2f / 3f)
                .focusRing(i, shape)
                .clip(shape)
                .background(K.surface2)
                .clickable(interactionSource = i, indication = null, onClick = onClick),
        ) {
            if (image != null) AsyncImage(image, title, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            else Text(title.orEmpty(), Modifier.align(Alignment.Center).padding(8.dp), textAlign = TextAlign.Center, color = K.muted)
            if (progress != null) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth().height(4.dp).background(Color(0x66000000))) {
                Box(Modifier.fillMaxWidth(progress.coerceIn(0f, 1f)).height(4.dp).background(K.accent))
            }
        }
        if (title != null) Text(title, Modifier.padding(top = 6.dp), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, color = K.text)
    }
}

@Composable
fun Loading(label: String? = null, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        CircularProgressIndicator(color = K.accent)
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
fun SectionTitle(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier.padding(vertical = 8.dp), style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, color = K.text)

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
            .background(if (selected) K.accent else K.surface2)
            .clickable(interactionSource = i, indication = null, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        color = Color.White, fontSize = 14.sp, maxLines = 1,
    )
}
