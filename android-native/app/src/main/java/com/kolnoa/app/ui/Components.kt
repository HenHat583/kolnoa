package com.kolnoa.app.ui

import com.kolnoa.app.ui.screens.findActivity

import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import kotlinx.coroutines.launch
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.network.httpHeaders
import coil3.toBitmap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** Pill button that works the same with a finger and with a remote. White = what OK does now: on a TV that is the one the
 *  remote is on; on a phone, the page's main action. */
@Composable
fun KButton(
    text: String, onClick: () -> Unit, modifier: Modifier = Modifier, icon: ImageVector? = null,
    primary: Boolean = false, enabled: Boolean = true,
) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(50)
    val focused by i.collectIsFocusedAsState()
    val light = enabled && (focused || primary && !LocalTv.current)
    val bg = animateColorAsState(if (light) K.text else if (primary) Color(0x42F0EEE8) else K.fill2, tween(110), label = "btn")
    val fg by animateColorAsState(if (!enabled) K.dim else if (light) K.ink else K.text, tween(110), label = "btnText")
    Row(
        modifier
            .comesBack(i).focusRing(i, shape, ring = false)
            .clip(shape)
            .drawBehind { drawRect(bg.value) }
            .clickable(interactionSource = i, indication = null, enabled = enabled, onClick = onClick)
            .height(44.dp).padding(start = if (icon != null) 16.dp else 20.dp, end = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(20.dp), tint = fg)
        Text(text, color = fg, fontSize = 15.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
    }
}

@Composable
fun IconBtn(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, on: Boolean = false, size: Dp = 44.dp, tint: Color = K.text) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    val bg = animateColorAsState(if (focused) K.text else if (on) K.liveFill else K.text.copy(alpha = 0f), tween(110), label = "icon")
    Box(
        modifier
            .size(size)
            .comesBack(i).focusRing(i, CircleShape, 1.08f, ring = false)
            .clip(CircleShape)
            .drawBehind { drawRect(bg.value) }
            .clickable(interactionSource = i, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) { Icon(icon, label, tint = if (focused) K.ink else tint, modifier = Modifier.size(size * 0.55f)) }
}

/** Where the last poster pressed sits on screen: the preview card grows out of it. */
var lastTile: Rect? = null

/** A picture tile: comes closer under the remote, with a line of light around it and a little of the room's light on its top. */
@Composable
private fun Tile(ratio: Float, onClick: () -> Unit, onFocus: () -> Unit, onRest: (() -> Unit)? = null, content: @Composable BoxScope.(focused: Boolean) -> Unit) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(12.dp)
    val focused by i.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) onFocus() }
    // Resting on it for 3 s (the remote): its title starts loading in the background, ready for the card / player.
    LaunchedEffect(focused) { if (focused && onRest != null) { delay(3000); onRest() } }
    val light = animateFloatAsState(if (focused) 1f else 0f, tween(if (focused) 260 else 160), label = "light")
    var bounds by remember { mutableStateOf<Rect?>(null) }
    Box(
        Modifier
            .fillMaxWidth()
            .aspectRatio(ratio)
            .comesBack(i).focusRing(i, shape)
            .clip(shape)
            .background(K.surface2)
            .drawWithContent {
                drawContent()
                if (light.value > 0f) drawRect(Brush.radialGradient(listOf(Color(0xFFFFFCF4).copy(alpha = 0.2f * light.value), Color.Transparent), Offset(size.width / 2, 0f), size.maxDimension * 0.6f))
            }
            .onGloballyPositioned { bounds = it.boundsInWindow() }
            .clickable(interactionSource = i, indication = null) { lastTile = bounds; onClick() },
    ) { content(focused) }
}

@Composable
private fun Caption(title: String, sub: String? = null) = Row(Modifier.padding(top = 10.dp, start = 1.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
    Text(title, Modifier.weight(1f, fill = false), fontSize = 13.sp, lineHeight = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, color = K.soft, fontWeight = FontWeight.Medium)
    if (sub != null) Text(sub, color = K.dim, fontSize = 13.sp, lineHeight = 16.sp, maxLines = 1)
}

/** Poster (2:3) or landscape (16:9) tile with its title under it. */
@Composable
fun PosterCard(
    title: String?, image: String?, onClick: () -> Unit, width: Dp, landscape: Boolean = false,
    modifier: Modifier = Modifier, onFocus: (() -> Unit)? = null, onRest: (() -> Unit)? = null,
) = Column(modifier.width(width)) {
    var broken by remember(image) { mutableStateOf(false) }
    Tile(if (landscape) 16f / 9f else 2f / 3f, onClick, { if (onFocus != null) onFocus() else Ambient.art = image }, onRest) {
        if (image != null && !broken) FadeImage(image, title, Modifier.fillMaxSize(), onError = { broken = true })
        else Text(title.orEmpty(), Modifier.fillMaxSize().padding(10.dp), textAlign = TextAlign.Center, color = K.soft, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
    }
    if (title != null) Caption(title)
}

/** What is being watched: the title's wide art with its logo on it, how far it is and how much is left. */
@Composable
fun WatchingCard(title: String, sub: String?, art: String?, poster: String?, logo: String?, progress: Float?, left: String?, onClick: () -> Unit, width: Dp, modifier: Modifier = Modifier, onFocus: () -> Unit) = Column(modifier.width(width)) {
    var bad by remember(art) { mutableStateOf(art == null) }
    var logoOk by remember(logo) { mutableStateOf(logo != null) }
    Tile(16f / 9f, onClick, onFocus) {
        FadeImage(if (bad) poster else art, title, Modifier.fillMaxSize(), onError = { bad = true })
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.35f to Color.Transparent, 1f to Color(0xD90A0B0E))))
        if (logoOk) LogoImage(logo, null, Modifier.align(Alignment.BottomStart).padding(start = 14.dp, bottom = 32.dp).height(40.dp).widthIn(max = width * 0.6f), Alignment.BottomStart) { logoOk = false }
        Row(Modifier.align(Alignment.BottomStart).fillMaxWidth().padding(horizontal = 14.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (progress != null) Progress(progress, Modifier.weight(1f))
            if (left != null) Text(left, color = K.soft, fontSize = 11.sp, lineHeight = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1)
        }
    }
    Caption(title, sub)
}

/** How far along something is: a thin line, never a control. */
@Composable
fun Progress(value: Float, modifier: Modifier = Modifier, height: Dp = 3.dp, color: Color = K.text) =
    Box(modifier.height(height).clip(CircleShape).background(Color(0x40F0EEE8))) { Box(Modifier.fillMaxWidth(value.coerceIn(0f, 1f)).fillMaxHeight().clip(CircleShape).background(color)) }

/** The bottom of a picture fades out into the room light, from [from] of its height on. */
fun Modifier.melt(from: Float) = graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
    .drawWithContent { drawContent(); drawRect(Brush.verticalGradient(from to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn) }

/** A picture that arrives softly instead of popping in; one already in memory is simply there. */
@Composable
fun FadeImage(url: String?, label: String?, modifier: Modifier = Modifier, alignment: Alignment = Alignment.Center, onError: () -> Unit = {}) {
    val a = remember(url) { Animatable(0f) }
    var loaded by remember(url) { mutableStateOf<Boolean?>(null) } // true: from memory
    LaunchedEffect(loaded) { loaded?.let { if (it) a.snapTo(1f) else a.animateTo(1f, tween(320)) } }
    AsyncImage(url, label, modifier.graphicsLayer { alpha = a.value }, contentScale = ContentScale.Crop, alignment = alignment,
        onSuccess = { loaded = it.result.dataSource == coil3.decode.DataSource.MEMORY_CACHE }, onError = { onError() })
}

/** A title's or a channel's logo. One drawn in dark ink for a white page is shown in white; one only partly dark reports it
 *  through [onInk], for the tile to go light under it. */
@Composable
fun LogoImage(url: String?, label: String?, modifier: Modifier = Modifier, alignment: Alignment = Alignment.Center, onInk: (Ink) -> Unit = {}, onError: () -> Unit) {
    val ctx = LocalContext.current
    var ink by remember(url) { mutableStateOf(Ink.Fine) }
    var pic by remember(url) { mutableStateOf<coil3.Image?>(null) }
    LaunchedEffect(pic) { pic?.let { p -> ink = withContext(Dispatchers.Default) { runCatching { inkOf(p.toBitmap()) }.getOrDefault(Ink.Fine) }; onInk(ink) } }
    AsyncImage(remember(url) { ImageRequest.Builder(ctx).data(url).allowHardware(false).httpHeaders(com.kolnoa.app.ui.bob.WEB_HEADERS).build() }, label, modifier, alignment = alignment, contentScale = ContentScale.Fit,
        colorFilter = if (ink == Ink.Dark) ColorFilter.tint(K.text) else null, onSuccess = { pic = it.result.image }, onError = { onError() })
}

/** Placeholders in the shape of the row that's loading, breathing one after the other. */
@Composable
fun SkeletonRow(width: Dp, count: Int = 8, landscape: Boolean = false) {
    val t = rememberInfiniteTransition(label = "skeleton")
    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.padding(vertical = 6.dp)) {
        repeat(count) { n ->
            val a = t.animateFloat(0.45f, 1f, infiniteRepeatable(tween(1100, delayMillis = n * 60), RepeatMode.Reverse), label = "breathe")
            Column(Modifier.width(width).graphicsLayer { alpha = a.value }) {
                Box(Modifier.fillMaxWidth().aspectRatio(if (landscape) 16f / 9f else 2f / 3f).clip(RoundedCornerShape(12.dp)).background(K.surface))
                Box(Modifier.padding(top = 12.dp).fillMaxWidth(0.7f).height(10.dp).clip(RoundedCornerShape(4.dp)).background(K.surface))
            }
        }
    }
}

@Composable
fun Spinner(modifier: Modifier = Modifier, size: Dp = 44.dp) = CircularProgressIndicator(modifier.size(size), color = K.text, trackColor = K.fill, strokeWidth = 3.dp)

@Composable
fun Loading(label: String? = null, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        Spinner(size = 36.dp)
        if (label != null) Text(label, color = K.muted, fontSize = 15.sp)
    }
}

@Composable
fun Empty(title: String, body: String? = null, modifier: Modifier = Modifier, actions: @Composable RowScope.() -> Unit = {}) {
    Column(modifier.fillMaxWidth().padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, style = MaterialTheme.typography.titleLarge, color = K.text)
        if (body != null) Text(body, Modifier.widthIn(max = 460.dp), color = K.muted, fontSize = 15.sp, lineHeight = 22.sp, textAlign = TextAlign.Center)
        Row(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), content = actions)
    }
}

@Composable
fun PageTitle(text: String, modifier: Modifier = Modifier) = Text(text, modifier, color = K.text, fontSize = 30.sp, lineHeight = 36.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.5).sp, maxLines = 1)

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, kind: String? = null) = Row(modifier.padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(9.dp)) {
    Text(text, Modifier.alignByBaseline(), style = MaterialTheme.typography.titleLarge, color = K.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
    if (kind != null) Text(kind, Modifier.alignByBaseline(), color = K.dim, fontSize = 14.sp, fontWeight = FontWeight.Medium)
}

/** Selectable chip (filters, groups, seasons). The chosen one is filled; the one under the remote is white. */
@Composable
fun Chip(text: String, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(50)
    val focused by i.collectIsFocusedAsState()
    val light = focused || selected && !LocalTv.current
    val bg = animateColorAsState(if (light) K.text else if (selected) K.fill2 else K.text.copy(alpha = 0f), tween(110), label = "chip")
    val fg by animateColorAsState(if (light) K.ink else if (selected) K.text else K.muted, tween(110), label = "chipText")
    Text(
        text,
        modifier
            .comesBack(i).focusRing(i, shape, 1.04f, ring = false)
            .clip(shape)
            .drawBehind { drawRect(bg.value) }
            .clickable(interactionSource = i, indication = null, onClick = onClick)
            .padding(horizontal = 15.dp, vertical = 9.dp),
        color = fg, fontSize = 14.sp, lineHeight = 18.sp, maxLines = 1, fontWeight = FontWeight.Medium,
    )
}

/** A line of a list: white under the remote, softly filled when it is the current one. Its content gets the two text colours. */
@Composable
fun Line(onClick: () -> Unit, modifier: Modifier = Modifier, on: Boolean = false, pad: PaddingValues = PaddingValues(14.dp, 10.dp), content: @Composable RowScope.(fg: Color, dim: Color) -> Unit) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    val shape = RoundedCornerShape(12.dp)
    val bg = animateColorAsState(if (focused) K.text else if (on) K.fill2 else K.text.copy(alpha = 0f), tween(90), label = "line")
    Row(
        modifier.fillMaxWidth().comesBack(i).focusRing(i, shape, 1f, ring = false).clip(shape).drawBehind { drawRect(bg.value) }.clickable(interactionSource = i, indication = null, onClick = onClick).padding(pad),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) { content(if (focused) K.ink else K.text, if (focused) K.ink.copy(alpha = 0.68f) else K.muted) }
}

/** On / off, the whole line of it. */
@Composable
fun ToggleLine(text: String, on: Boolean, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier, detail: String? = null, icon: (@Composable () -> Unit)? = null) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    val bg = animateColorAsState(if (focused) K.fill2 else K.text.copy(alpha = 0f), tween(90), label = "toggle")
    val out = 12.dp // the light under the remote is wider than the text, which stays in line with the page
    Row(
        modifier.layout { m, c -> val o = out.roundToPx(); val p = m.measure(c.copy(minWidth = c.maxWidth + 2 * o, maxWidth = c.maxWidth + 2 * o)); layout(p.width - 2 * o, p.height) { p.place(-o, 0) } }
            .clip(RoundedCornerShape(14.dp)).drawBehind { drawRect(bg.value) }.toggleable(on, i, null, role = Role.Switch, onValueChange = onChange).heightIn(min = 56.dp).padding(horizontal = out, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        icon?.invoke()
        Column(Modifier.weight(1f)) {
            Text(text, color = K.text, fontSize = 16.sp)
            if (detail != null) Text(detail, color = K.dim, fontSize = 13.sp, lineHeight = 17.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Switch(on, null)
    }
}

/** Where something is along its length, to see and to move: a thin line that thickens under the finger or the remote. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SeekBar(value: Float, end: Float, onChange: (Float) -> Unit, onDone: () -> Unit, modifier: Modifier = Modifier) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    val pressed by i.collectIsPressedAsState()
    val dragged by i.collectIsDraggedAsState()
    val big = animateFloatAsState(if (focused || pressed || dragged) 1f else 0f, Motion.std(), label = "seek")
    Slider(
        value.coerceIn(0f, end), onChange, modifier, onValueChangeFinished = onDone, valueRange = 0f..end, interactionSource = i,
        thumb = { Box(Modifier.size(20.dp).graphicsLayer { val z = 0.55f + 0.45f * big.value; scaleX = z; scaleY = z; alpha = big.value.coerceIn(0f, 1f) }.background(K.text, CircleShape)) },
        track = { st ->
            Box(Modifier.fillMaxWidth().height(8.dp).drawBehind {
                val h = (4 + 3 * big.value).dp.toPx()
                val top = Offset(0f, (size.height - h) / 2)
                val r = CornerRadius(h / 2)
                drawRoundRect(Color(0x4DF0EEE8), top, Size(size.width, h), r)
                drawRoundRect(K.text, top, Size(size.width * (st.value / end).coerceIn(0f, 1f), h), r)
            })
        },
    )
}

/** Something not going to plan, over a playing picture. */
@Composable
fun Notice(title: String, body: String? = null, modifier: Modifier = Modifier, actions: @Composable RowScope.() -> Unit) = Column(
    modifier.widthIn(max = 460.dp).panel().padding(26.dp), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp),
) {
    Text(title, color = K.text, fontSize = 20.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    if (body != null) Text(body, color = K.muted, fontSize = 15.sp, lineHeight = 21.sp, textAlign = TextAlign.Center)
    Row(Modifier.padding(top = 10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), content = actions)
}

/** A finger on something that isn't a control (a shade behind a dialog): the remote never stops on it. */
fun Modifier.onTap(f: () -> Unit) = composed { val now by rememberUpdatedState(f); this.pointerInput(Unit) { detectTapGestures { now() } } }

/** Inside a dialog that brings its own shade and movement: the system's would only jump in before it. */
@Composable
fun BareWindow() {
    val w = (LocalView.current.parent as? DialogWindowProvider)?.window
    val host = androidx.compose.ui.platform.LocalContext.current.findActivity()?.window
    SideEffect {
        w?.setDimAmount(0f); w?.setWindowAnimations(0)
        // Over a full-screen player (its bars hidden) the menu's own window keeps them hidden too (OLED, 1.4.6).
        if (w != null && host != null && androidx.core.view.ViewCompat.getRootWindowInsets(host.decorView)?.isVisible(androidx.core.view.WindowInsetsCompat.Type.statusBars()) == false)
            androidx.core.view.WindowCompat.getInsetsController(w, w.decorView).run {
                systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
            }
    }
}

/** Choices and options: in from the right on a TV, where the picture stays in view; up from the bottom on a phone. It leaves
 *  the way it came. */
@Composable
fun Sheet(onDismiss: () -> Unit, content: @Composable ColumnScope.(close: () -> Unit) -> Unit) {
    val tv = LocalTv.current
    val p = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    var leaving by remember { mutableStateOf(false) }
    val done by rememberUpdatedState(onDismiss)
    val close = { if (!leaving) { leaving = true; scope.launch { p.animateTo(0f, tween(150, easing = EaseOutStrong)); done() } }; Unit }
    LaunchedEffect(Unit) { p.animateTo(1f, Motion.slow()) }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BareWindow()
        BoxWithConstraints(Modifier.fillMaxSize().drawBehind { drawRect(K.bg.copy(alpha = (0.5f * p.value).coerceIn(0f, 1f))) }.onTap(close)) {
            val shape = if (tv) RoundedCornerShape(24.dp) else RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp)
            Column(
                (if (tv) Modifier.align(Alignment.CenterEnd).padding(20.dp).width(400.dp) else Modifier.align(Alignment.BottomCenter).widthIn(max = 560.dp).fillMaxWidth().heightIn(max = maxHeight * 0.88f))
                    .graphicsLayer { if (tv) translationX = (1 - p.value) * 90.dp.toPx() else translationY = (1 - p.value) * size.height; alpha = if (tv) (p.value * 1.5f).coerceIn(0f, 1f) else 1f }
                    .clip(shape).background(K.surface).onTap {}.then(if (tv) Modifier else Modifier.navigationBarsPadding())
                    .padding(start = 14.dp, end = 14.dp, top = 22.dp, bottom = 14.dp),
            ) { content(close) }
        }
    }
}

/** A dialog's panel: arrives with a small movement towards the viewer. */
fun Modifier.panel(shape: RoundedCornerShape = RoundedCornerShape(26.dp)): Modifier = composed {
    val p = remember { Animatable(0f) }
    LaunchedEffect(Unit) { p.animateTo(1f, Motion.std()) }
    this.graphicsLayer { val s = 0.94f + 0.06f * p.value; scaleX = s; scaleY = s; alpha = (p.value * 1.6f).coerceIn(0f, 1f) }.clip(shape).background(K.surface)
}

/** Arrives once, when it first shows: a short rise into place, [n] beats after the first. Coming back to the page finds it there. */
fun Modifier.arrive(n: Int = 0): Modifier = composed {
    var here by rememberSaveable { mutableStateOf(false) }
    val p = remember { Animatable(if (here) 1f else 0f) }
    LaunchedEffect(Unit) { if (!here) { delay(45L * n); here = true; p.animateTo(1f, Motion.slow()) } }
    this.graphicsLayer { alpha = (p.value * 1.4f).coerceIn(0f, 1f); translationY = (1 - p.value) * (10 + 5 * n).dp.toPx() }
}

/** The tile the remote left a page from: coming back to the page puts it there again. */
class Place(private val left: MutableState<String?>) {
    private var want = left.value
    fun on(key: String) { left.value = key; want = null }
    @Composable
    fun tile(key: String): Modifier {
        if (want != key || !LocalTv.current) return Modifier
        val r = remember { FocusRequester() }
        LaunchedEffect(Unit) { repeat(60) { withFrameNanos {}; if (runCatching { r.requestFocus() }.getOrDefault(false)) return@LaunchedEffect; delay(30) } } // (a page coming back fades in first: ~2 s)
        return Modifier.focusRequester(r)
    }
}
@Composable
fun rememberPlace(): Place { val s = rememberSaveable { mutableStateOf<String?>(null) }; return remember { Place(s) } }

/** Room above and below a row for the focused tile's lift and ring (a lazy row clips at its padding), without moving
 *  the layout: the row is measured `v` taller at each end and drawn over its neighbours there. Pair with `v` more
 *  vertical content padding. */
fun Modifier.bleed(v: Dp) = layout { m, c ->
    val px = v.roundToPx()
    val p = m.measure(if (c.hasBoundedHeight) c.copy(maxHeight = c.maxHeight + 2 * px) else c)
    layout(p.width, (p.height - 2 * px).coerceAtLeast(0)) { p.place(0, -px) }
}
