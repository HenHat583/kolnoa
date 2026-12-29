@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
package com.kolnoa.app.ui.screens

import android.graphics.Bitmap
import android.graphics.Color as Pixel
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.zIndex
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import coil3.imageLoader
import coil3.network.httpHeaders
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.request.transformations
import coil3.size.Size
import coil3.toBitmap
import coil3.transform.Transformation
import com.kolnoa.app.R
import com.kolnoa.app.data.*
import com.kolnoa.app.engine.Engine
import com.kolnoa.app.ui.LocalTv
import com.kolnoa.app.ui.Loading
import com.kolnoa.app.ui.Routes
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// Live TV as ha2k (Codex) draws it — copied from Hen's D:\ha2k-codex (Broadcast.kt, Guide.kt, Elements.kt, Cinema.kt's
// ChannelSwitcher), on Kolnoa's own Store and engine. Kolnoa's parts stay: catch-up, recording, DVR, favourites, numbers.

object Cx {
    val Ink = Color(0xff090d12)
    val Basalt = Color(0xff192129)
    val Mist = Color(0xffabb7c2)
    val Paper = Color(0xfff5f8fa)
    val Mint = Color(0xff88eedc)
    val Signal = Color(0xffff635d)
    val Clear = Color.Transparent
    val Veil = Paper.copy(.105f)
    val Dim = Ink.copy(.75f)
    val font = FontFamily(Font(R.font.manrope450, FontWeight.Normal), Font(R.font.manrope650, FontWeight.SemiBold), Font(R.font.manrope800, FontWeight.ExtraBold))
    val snap = CubicBezierEasing(.23f, 1f, .32f, 1f)
    const val HALF_HOUR = 1_800_000L
    const val DAY = 86_400_000L
}
private const val HIDDEN = "__hidden"
@Composable private fun margin() = if (LocalTv.current) 44.dp else 20.dp
@Composable private fun cardShape() = RoundedCornerShape(if (LocalTv.current) 10.dp else 15.dp)
private val heroShape = RoundedCornerShape(24.dp)
fun cxClock(ms: Long, pattern: String = "HH:mm"): String = SimpleDateFormat(pattern, Locale.ENGLISH).format(Date(ms))
private fun Prog.fraction(t: Long = System.currentTimeMillis()) = ((t - s).toFloat() / maxOf(1L, e - s)).coerceIn(0f, 1f)
private fun List<Prog>.at(t: Long) = firstOrNull { it.s <= t && it.e > t }
private fun shortName(c: J) = (c.str("name") ?: "").substringBefore(" (")

// ---------------------------------------------------------------- the guide, held for every screen (loaded at launch)

object GuideCache {
    private val _v = MutableStateFlow(0)
    val version = _v.asStateFlow()
    @Volatile private var held: Map<String, List<Prog>> = emptyMap()
    var loading by mutableStateOf(false)
    fun of(id: String) = held[id] ?: emptyList()
    fun has(id: String) = held.containsKey(id)
    /** Programmes of [ids] between [from] and [to], merged into what is held (the engine answers from its own cache). */
    suspend fun load(ids: List<String>, from: Long, to: Long) {
        if (ids.isEmpty()) return
        loading = true
        try {
            val g = Store.epg(ids, from, to)
            val m = HashMap(held)
            for (id in ids) m[id] = (m[id].orEmpty() + progs(g, id)).distinctBy { it.s }.sortedBy { it.s }
            held = m
            _v.value++
        } finally { loading = false }
    }
}

/** Launch: channels, logos and the guide come in the background, and the channel watched last is opened in the engine
 *  (connected and buffering), so Live TV, the guide and that channel open at once. At most one such warm connection —
 *  the same viewer as the player, so the engine closes it the moment anything else is tuned (providers allow 2). */
object LiveWarm {
    private var job: Job? = null
    private var keep: Job? = null
    private var session: String? = null
    var channel: String? = null; private set

    fun start(ctx: android.content.Context) {
        if (job?.isActive == true) return
        job = Store.scope.launch {
            if (Store.s.sources.isEmpty()) return@launch
            val all = runCatching { ChannelCache.get() }.getOrNull() ?: return@launch
            val org = organize(all, Store.s.tv, Store.s.profile?.bool("kids") == true)
            val list = org.lists[ALL].orEmpty()
            warmLast()
            val loader = ctx.imageLoader
            list.take(120).forEach { c -> c.str("logo")?.takeIf { it.isNotBlank() }?.let { loader.enqueue(logoRequest(ctx, it)) } }
            val ids = list.take(400).mapNotNull { it.str("id") }
            var n = 0
            while (isActive) {
                val t = System.currentTimeMillis()
                runCatching { GuideCache.load(ids, t - 6 * 3600_000L, t + 30 * 3600_000L) }
                delay(if (n++ < 2) 15_000 else 10 * 60_000L)
            }
        }
    }

    fun warmLast() {
        val id = Store.s.tv.strs("recent").firstOrNull() ?: return
        if (id == channel && session != null) return
        val g = gen
        Store.scope.launch {
            val r = runCatching { Store.dvr(id, LIVE_VIEWER) }.getOrNull() ?: return@launch
            val sid = r.str("id") ?: return@launch // (a plain TS channel plays directly: nothing to hold)
            if (g != gen) { if (!usedLast) Store.release(sid); return@launch } // something started meanwhile (the player: it's its session now)
            session = sid
            channel = id
            keep?.cancel()
            // held for up to 10 minutes, then let go (the engine also drops it 3 minutes after the last ping)
            keep = Store.scope.launch { repeat(30) { delay(20_000); session?.let { Store.keepalive(it) } ?: return@launch }; release() }
        }
    }
    /** The live player took the warm session over: it pings and releases it itself from now on. */
    private var gen = 0
    private var usedLast = false
    fun used() { gen++; usedLast = true; keep?.cancel(); session = null; channel = null }
    /** Something else starts (a film, the app goes away): the warm connection is given back. */
    fun release() { gen++; usedLast = false; keep?.cancel(); session?.let { Store.release(it) }; session = null; channel = null }
}

// ---------------------------------------------------------------- Codex's elements

@Composable
fun CxLabel(value: String, size: Int = if (LocalTv.current) 14 else 16, color: Color = Cx.Paper, weight: Int = 450, mod: Modifier = Modifier, lines: Int = 1, center: Boolean = false) {
    Text(value, mod, color = color, fontSize = size.sp, lineHeight = (size * 1.31f).sp, fontFamily = Cx.font,
        fontWeight = FontWeight(weight), letterSpacing = (if (size >= 23) -size * .034f else -size * .008f).sp,
        maxLines = lines, overflow = TextOverflow.Ellipsis, textAlign = if (center) TextAlign.Center else TextAlign.Start)
}
@Composable fun CxGlyph(res: Int, size: Int = 21, color: Color = Cx.Paper, desc: String? = null) = Icon(painterResource(res), desc, Modifier.size(size.dp), tint = color)

@Composable fun cxAutoFocus(active: Boolean = true): Modifier {
    if (!LocalTv.current || !active) return Modifier
    val request = remember { FocusRequester() }
    LaunchedEffect(request) { withFrameNanos {}; runCatching { request.requestFocus() } }
    return Modifier.focusRequester(request)
}

@Composable
fun Modifier.cxPress(onClick: () -> Unit, shape: Shape = cardShape(), focus: () -> Unit = {}, hold: (() -> Unit)? = null, highlight: Boolean = true, zoom: Float = 1.045f): Modifier {
    val interaction = remember { MutableInteractionSource() }
    val down by interaction.collectIsPressedAsState()
    var hot by remember { mutableStateOf(false) }
    val scale = animateFloatAsState(if (down) .964f else if (hot) zoom else 1f, tween(140, easing = Cx.snap), label = "press")
    return this.zIndex(if (hot) 2f else 0f)
        .graphicsLayer { scaleX = scale.value; scaleY = scale.value }
        .onFocusChanged { hot = it.isFocused; if (it.isFocused) focus() }
        .then(if (hot && highlight) Modifier.border(2.3.dp, Cx.Paper, shape) else Modifier)
        .clip(shape)
        .combinedClickable(interactionSource = interaction, indication = null, onLongClick = hold, role = Role.Button, onClick = onClick)
}

@Composable
fun CxAction(text: String = "", icon: Int = 0, mod: Modifier = Modifier, primary: Boolean = false, selected: Boolean = false, desc: String = text, small: Boolean = false, click: () -> Unit) {
    val tv = LocalTv.current
    var hot by remember { mutableStateOf(false) }
    val bg = when { hot -> Cx.Mint; primary -> Cx.Paper; selected -> Cx.Mint.copy(.2f); else -> Cx.Veil }
    val fg = when { hot || primary -> Cx.Ink; selected -> Cx.Mint; else -> Cx.Paper }
    val height = if (small) (if (tv) 32 else 40).dp else (if (tv) 38 else 48).dp
    Row(mod.height(height).widthIn(min = height).onFocusChanged { hot = it.isFocused }
        .cxPress(click, CircleShape, highlight = false).background(bg).semantics { contentDescription = desc }
        .padding(horizontal = if (text.isEmpty()) 0.dp else if (small) 14.dp else 18.dp),
        horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
        if (icon != 0) CxGlyph(icon, if (tv) 18 else 21, fg)
        if (text.isNotEmpty()) {
            if (icon != 0) Spacer(Modifier.width(7.dp))
            CxLabel(text, if (tv) 13 else if (small) 14 else 15, fg, if (primary || hot) 800 else 650)
        }
    }
}

@Composable
fun CxLine(title: String, sub: String = "", icon: Int = 0, mod: Modifier = Modifier, chosen: Boolean = false, click: () -> Unit) {
    val tv = LocalTv.current
    var hot by remember { mutableStateOf(false) }
    Row(mod.fillMaxWidth().onFocusChanged { hot = it.isFocused }.cxPress(click, highlight = false, zoom = 1.012f)
        .background(if (hot) Cx.Paper else if (chosen) Cx.Mint.copy(.13f) else Cx.Paper.copy(.048f)).padding(horizontal = 16.dp, vertical = if (tv) 11.dp else 15.dp),
        horizontalArrangement = Arrangement.spacedBy(13.dp), verticalAlignment = Alignment.CenterVertically) {
        val fg = if (hot) Cx.Ink else if (chosen) Cx.Mint else Cx.Paper
        if (icon != 0) CxGlyph(icon, 22, fg)
        Column(Modifier.weight(1f)) {
            CxLabel(title, if (tv) 15 else 16, fg, 650, lines = 2)
            if (sub.isNotBlank()) CxLabel(sub, 13, if (hot) Cx.Basalt else Cx.Mist, lines = 2)
        }
        CxGlyph(if (chosen) R.drawable.cx_check else R.drawable.cx_caret_right, 17, fg)
    }
}

@Composable
fun CxSheet(title: String, close: () -> Unit, body: @Composable ColumnScope.() -> Unit) {
    val tv = LocalTv.current
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false)) {
        Box(Modifier.fillMaxSize().background(Cx.Ink.copy(.52f)).imePadding()
            .clickable(remember { MutableInteractionSource() }, null) { close() }, contentAlignment = if (tv) Alignment.Center else Alignment.BottomCenter) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 16.dp).widthIn(max = 480.dp).fillMaxWidth().fillMaxHeight(.88f).wrapContentHeight(if (tv) Alignment.CenterVertically else Alignment.Bottom)
                .clip(heroShape).background(Cx.Basalt).cxBlock().padding(18.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    CxLabel(title, 21, Cx.Paper, 800, Modifier.weight(1f), 2)
                    CxAction(icon = R.drawable.cx_x, desc = "Close", small = true, click = close)
                }
                Column(Modifier.verticalScroll(rememberScrollState()).padding(3.dp), verticalArrangement = Arrangement.spacedBy(8.dp), content = body)
            }
        }
    }
}
@Composable private fun Modifier.cxBlock() = this.focusProperties { canFocus = false }.clickable(remember { MutableInteractionSource() }, null) {}

@Composable
private fun CxField(value: String, hint: String, mod: Modifier = Modifier, change: (String) -> Unit) {
    val tv = LocalTv.current
    val keyboard = LocalSoftwareKeyboardController.current
    val fm = LocalFocusManager.current
    OutlinedTextField(value, change, mod.fillMaxWidth().onPreviewKeyEvent {
        if (tv && it.type == KeyEventType.KeyDown && (it.key == Key.DirectionDown || it.key == Key.DirectionUp)) {
            keyboard?.hide(); fm.moveFocus(if (it.key == Key.DirectionDown) FocusDirection.Down else FocusDirection.Up)
        } else false
    }, singleLine = true, label = { CxLabel(hint, 13, Cx.Mist) },
        textStyle = TextStyle(color = Cx.Paper, fontFamily = Cx.font, fontSize = 16.sp),
        shape = RoundedCornerShape(16.dp), colors = OutlinedTextFieldDefaults.colors(focusedBorderColor = Cx.Mint, unfocusedBorderColor = Cx.Veil, unfocusedContainerColor = Cx.Veil, focusedContainerColor = Cx.Veil),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done, keyboardType = KeyboardType.Text),
        keyboardActions = KeyboardActions(onDone = { keyboard?.hide(); fm.moveFocus(FocusDirection.Down) }))
}

@Composable
private fun CxEmpty(title: String, note: String = "", action: String = "", click: () -> Unit = {}) {
    Column(Modifier.fillMaxWidth().padding(margin()), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
        CxLabel(title, 21, Cx.Paper, 800, lines = 3, center = true)
        if (note.isNotEmpty()) CxLabel(note, 15, Cx.Mist, lines = 4, center = true)
        if (action.isNotEmpty()) CxAction(action, mod = cxAutoFocus(), primary = true, click = click)
    }
}

@Composable fun CxMeter(fraction: Float, mod: Modifier = Modifier, color: Color = Cx.Mint) {
    Box(mod.fillMaxWidth().height(3.dp).clip(CircleShape).background(Cx.Paper.copy(.23f))) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(fraction.coerceIn(0f, 1f)).background(color))
    }
}

@Composable
private fun CxHeading(text: String, more: @Composable RowScope.() -> Unit = {}) {
    val tv = LocalTv.current
    Row(Modifier.fillMaxWidth().then(if (tv) Modifier else Modifier.statusBarsPadding()).padding(horizontal = margin(), vertical = if (tv) 10.dp else 14.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(11.dp)) {
        CxLabel(text, if (tv) 27 else 28, Cx.Paper, 800, Modifier.weight(1f))
        more()
    }
}

// ---------------------------------------------------------------- logos (BobTV's cut-out, as Codex uses it)

private object Cutout : Transformation() {
    override val cacheKey = "bob-bare-v1"
    override suspend fun transform(input: Bitmap, size: Size) = com.kolnoa.app.ui.bob.bareLogo(input)
}
fun logoRequest(ctx: android.content.Context, url: String) = ImageRequest.Builder(ctx).data(url).size(344, 200).allowHardware(false)
    .httpHeaders(com.kolnoa.app.ui.bob.WEB_HEADERS).transformations(Cutout).build()
// A quiet backdrop from the broadcast mark, following BobTV's channel tiles.
private fun tint(image: Bitmap): Color {
    val b = Bitmap.createScaledBitmap(image, 18, 18, true)
    var x = 0.0; var y = 0.0; var n = 0
    val hsv = FloatArray(3)
    for (i in 0..17) for (j in 0..17) {
        val p = b.getPixel(i, j)
        if (Pixel.alpha(p) < 125) continue
        Pixel.colorToHSV(p, hsv)
        if (hsv[1] < .32f) continue
        val h = Math.toRadians(hsv[0].toDouble())
        x += Math.cos(h); y += Math.sin(h); n++
    }
    return if (n < 7) Color(0xff354452) else Color(Pixel.HSVToColor(floatArrayOf(((Math.toDegrees(Math.atan2(y, x)) + 360) % 360).toFloat(), .58f, .39f)))
}
private val tints = HashMap<String, Color>()

@Composable
fun StationLogo(ch: J, mod: Modifier, field: Boolean = false) {
    val context = LocalContext.current
    val url = ch.str("logo").orEmpty()
    var failed by remember(url) { mutableStateOf(false) }
    var accent by remember(url) { mutableStateOf(tints[url] ?: Color(0xff334354)) }
    var ready by remember(url) { mutableStateOf(false) }
    val request = remember(url) { logoRequest(context, url) }
    Box(mod.then(if (field) Modifier.background(Brush.linearGradient(listOf(accent, lerp(accent, Cx.Ink, .72f)))) else Modifier), contentAlignment = Alignment.Center) {
        if (!ready || failed || url.isBlank()) CxLabel(shortName(ch).take(23), if (field) 15 else 11, Cx.Paper, 800, Modifier.padding(5.dp), 2, true)
        if (!failed && url.isNotBlank()) AsyncImage(request, null, Modifier.fillMaxSize(if (field) .64f else .84f), contentScale = ContentScale.Fit,
            onError = { failed = true }, onSuccess = { ready = true; if (field && url !in tints) runCatching { accent = tint(it.result.image.toBitmap()); tints[url] = accent } })
    }
}

// ---------------------------------------------------------------- the channels

private class Lineup(val org: Organized, val all: List<J>, val tvState: J) {
    val hidden = tvState.strs("hidden").toSet()
    val hiddenGroups = tvState.strs("hiddenGroups").toSet()
    val hiddenList = all.filter { it.str("id") in hidden || (it.str("group") ?: "") in hiddenGroups }
    val groups = listOfNotNull(ALL, FAV.takeIf { org.lists[FAV]!!.isNotEmpty() }, RECENT.takeIf { org.lists[RECENT]!!.isNotEmpty() }) + org.groups +
        listOfNotNull(HIDDEN.takeIf { hiddenList.isNotEmpty() })
    fun list(g: String) = if (g == HIDDEN) hiddenList else org.lists[g] ?: emptyList()
}
private fun label(g: String) = when (g) { ALL -> "All"; FAV -> "Favorites"; RECENT -> "Recent"; HIDDEN -> "Hidden"; else -> g }

@Composable
private fun rememberLineup(): Lineup? {
    val st by Store.state.collectAsStateWithLifecycle()
    var all by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(st.sources) { all = runCatching { ChannelCache.get() }.getOrDefault(emptyList()) }
    val a = all ?: return null
    return remember(a, st.tv, st.profile) { Lineup(organize(a, st.tv, st.profile?.bool("kids") == true), a, st.tv) }
}

/** Keeps the guide of [ids] coming (what launch loaded stays); the version, to draw again. */
@Composable
private fun rememberGuide(ids: List<String>, from: Long = System.currentTimeMillis() - 6 * 3600_000L, to: Long = System.currentTimeMillis() + 30 * 3600_000L): Int {
    val v by GuideCache.version.collectAsStateWithLifecycle()
    LaunchedEffect(ids, from / Cx.DAY, to / Cx.DAY) {
        val missing = ids.filter { !GuideCache.has(it) }
        if (missing.isNotEmpty()) runCatching { GuideCache.load(missing, from, to) }
        delay(15_000)
        runCatching { GuideCache.load(ids.take(400), from, to) } // (the engine may have been still loading the first time)
    }
    return v
}

@Composable private fun rememberNow(): Long {
    var t by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (isActive) { delay(20_000); t = System.currentTimeMillis() } }
    return t
}

/** Where the guide opens: on this channel (Programme guide from a channel, TV guide from the player). */
object GuideStart { var channel: String? = null }

private fun markWatched(id: String) = Store.saveTv(mapOf("recent" to (listOf(id) + Store.s.tv.strs("recent").filter { it != id }).take(30)))

@Composable
private fun ChannelTile(ch: J, number: Int?, favourite: Boolean, now: Long, mod: Modifier, open: () -> Unit, options: () -> Unit) {
    val tv = LocalTv.current
    val programme = GuideCache.of(ch.str("id")!!).at(now)
    Column(mod.onPreviewKeyEvent { if (it.key == Key.Menu && it.type == KeyEventType.KeyDown) { options(); true } else false }) {
        Box(Modifier.fillMaxWidth().aspectRatio(16f / 9).semantics { contentDescription = (ch.str("name") ?: "") + (number?.let { ", $it" } ?: "") }
            .cxPress(open, hold = options)) {
            StationLogo(ch, Modifier.fillMaxSize(), true)
            if (number != null) CxLabel("$number", 11, Cx.Paper.copy(.83f), 650, Modifier.padding(8.dp))
            if (favourite) Box(Modifier.align(Alignment.TopEnd).padding(8.dp)) { CxGlyph(R.drawable.cx_heart_fill, 15, Cx.Mint) }
            if (programme != null) CxMeter(programme.fraction(now), Modifier.align(Alignment.BottomCenter))
        }
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.padding(top = 5.dp)) {
            CxLabel(programme?.t ?: shortName(ch), if (tv) 12 else 14, if (programme == null) Cx.Mist else Cx.Paper, 650, Modifier.weight(1f))
            if (!tv) Box(Modifier.cxPress(options, CircleShape).padding(horizontal = 6.dp, vertical = 4.dp)) { CxGlyph(R.drawable.cx_dots_three_bold, 18, Cx.Mist, "Channel options") }
        }
    }
}

@Composable
private fun GuideButton(mod: Modifier, channels: List<J>, click: () -> Unit) {
    val tv = LocalTv.current
    Box(mod.height(if (tv) 49.dp else 70.dp).cxPress(click, zoom = 1.025f).background(Color(0xff255652)).semantics { contentDescription = "TV guide" }) {
        Row(Modifier.align(Alignment.CenterEnd).fillMaxWidth(.6f).graphicsLayer { rotationZ = -12f; scaleX = 1.2f; scaleY = 1.55f }, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
            channels.take(5).forEach { c -> StationLogo(c, Modifier.weight(1f).fillMaxHeight(), true) }
        }
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to Color(0xff1f5956), .45f to Color(0xff1f5956), 1f to Cx.Clear)))
        Row(Modifier.align(Alignment.CenterStart).padding(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(9.dp), verticalAlignment = Alignment.CenterVertically) {
            CxGlyph(R.drawable.cx_calendar_dots, 22, Cx.Mint)
            CxLabel("TV guide", if (tv) 16 else 20, Cx.Paper, 800)
            CxGlyph(R.drawable.cx_caret_right, 15, Cx.Paper)
        }
    }
}

@Composable
fun CodexLiveScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
    LaunchedEffect(Unit) { LiveWarm.warmLast() }
    if (st.sources.isEmpty()) {
        Column(Modifier.fillMaxSize().background(Cx.Ink)) {
            CxHeading("Live TV")
            CxEmpty("Your channels, together", "Add an M3U playlist or connect an Xtream account in Settings.", "Add playlist") { nav.navigate("settings") }
        }
        return
    }
    val lineup = rememberLineup() ?: return Box(Modifier.fillMaxSize().background(Cx.Ink)) { Loading("Loading channels…") }
    var group by rememberSaveableGroup()
    if (group !in lineup.groups) group = ALL
    val list = lineup.list(group)
    val ids = remember(list) { list.take(400).mapNotNull { it.str("id") } }
    rememberGuide(ids)
    val now = rememberNow()
    val favs = st.tv.strs("favorites").toSet()
    val last = st.tv.strs("recent").firstOrNull()
    val open = { c: J -> val id = c.str("id")!!; markWatched(id); nav.navigate(Routes.watch(id, if (group == HIDDEN) ALL else group)) }
    var options by remember { mutableStateOf<J?>(null) }
    options?.let { c -> ChannelMenu(nav, c, null, lineup, group) { options = null } }
    val guide = { GuideStart.channel = null; nav.navigate(Routes.guide(if (group == HIDDEN) ALL else group)) }
    val guideFocus = remember { FocusRequester() }
    // (TV: the remote starts on the channel watched last, and comes back to it from the player)
    val first = remember { FocusRequester() }
    var inGrid by remember { mutableStateOf(false) }
    val startAt = list.indexOfFirst { it.str("id") == last }.coerceAtLeast(0)
    if (tv) LaunchedEffect(list.isNotEmpty()) {
        if (list.isEmpty()) return@LaunchedEffect
        repeat(30) { withFrameNanos {}; if (runCatching { first.requestFocus() }.getOrDefault(false)) { repeat(8) { delay(100); if (!inGrid) runCatching { first.requestFocus() } }; return@LaunchedEffect } }
    }
    Column(Modifier.fillMaxSize().background(Cx.Ink)) {
        CxHeading("Live TV") {
            if (tv) GuideButton(Modifier.focusRequester(guideFocus).width(239.dp), lineup.org.lists[ALL].orEmpty(), guide)
            CxAction(if (tv) "Recordings" else "", R.drawable.cx_record, desc = "Recordings") { nav.navigate("recordings") }
            CxAction(icon = R.drawable.cx_sliders_horizontal, desc = "Playlists") { nav.navigate("settings") }
        }
        if (!tv) GuideButton(Modifier.padding(horizontal = margin(), vertical = 6.dp).fillMaxWidth(), lineup.org.lists[ALL].orEmpty(), guide)
        LazyRow(contentPadding = PaddingValues(horizontal = margin(), vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            itemsIndexed(lineup.groups) { _, g -> CxAction(label(g), mod = if (tv) Modifier.focusProperties { up = guideFocus } else Modifier, selected = g == group, small = true) { group = g } }
        }
        if (list.isEmpty()) CxEmpty("No channels here", "Hold a channel to change its favorites or visibility.", "All channels") { group = ALL }
        key(group) {
            LazyVerticalGrid(GridCells.Fixed(if (tv) 6 else 2), Modifier.fillMaxSize().onFocusChanged { inGrid = it.hasFocus }, rememberLazyGridState(maxOf(0, startAt / (if (tv) 6 else 2) * (if (tv) 6 else 2))),
                contentPadding = PaddingValues(start = margin(), end = margin(), top = 12.dp, bottom = if (tv) 40.dp else 96.dp),
                horizontalArrangement = Arrangement.spacedBy(13.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                items(list, key = { it.str("id")!! }) { c ->
                    val id = c.str("id")!!
                    ChannelTile(c, lineup.org.numberOf(id), id in favs, now, if (list.getOrNull(startAt) === c) Modifier.focusRequester(first) else Modifier, { open(c) }, { options = c })
                }
            }
        }
    }
}
@Composable private fun rememberSaveableGroup() = androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(ALL) }

/** Watch, from the start, record, favourite, guide, number, guide match, order and visibility (Codex's ChannelMenu). */
@Composable
private fun ChannelMenu(nav: NavHostController, ch: J, p: Prog?, lineup: Lineup, group: String, inGuide: Boolean = false, close: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val id = ch.str("id")!!
    var mode by remember { mutableStateOf("") }
    var number by remember { mutableStateOf(lineup.tvState.obj("numbers")?.int(id)?.toString() ?: "") }
    var matches by remember { mutableStateOf(emptyList<J>()) }
    var search by remember { mutableStateOf("") }
    var recs by remember { mutableStateOf(emptyList<J>()) }
    LaunchedEffect(Unit) { recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(emptyList()) }
    val favs = lineup.tvState.strs("favorites")
    val favourite = id in favs
    val now = System.currentTimeMillis()
    val g = if (group == HIDDEN) ALL else group
    val watch = { from: Long? -> markWatched(id); nav.navigate(Routes.watch(id, g, from)) }
    CxSheet(ch.str("name") ?: "", close) {
        if (mode == "number") {
            CxField(number, "Channel number", cxAutoFocus()) { number = it.filter(Char::isDigit).take(5) }
            CxLine("Save") { setChannelNumber(lineup.tvState, id, number.toIntOrNull()?.takeIf { it > 0 }); close() }
        } else if (mode == "match") {
            LaunchedEffect(Unit) { matches = runCatching { (Http.get("${Engine.BASE}/api/iptv/epg-channels") as kotlinx.serialization.json.JsonArray).mapNotNull { it as? JsonObject } }.getOrDefault(emptyList()) }
            CxField(search, "Find a guide channel", cxAutoFocus()) { search = it }
            CxLine("Automatic") { matchGuide(id, null); close() }
            matches.filter { (it.str("name") ?: "").contains(search, true) }.take(50).forEach { e ->
                CxLine(e.str("name") ?: "", e.str("id") ?: "") { matchGuide(id, e.str("id")); close() }
            }
        } else {
            if (p != null) {
                CxLabel("${cxClock(p.s)} – ${cxClock(p.e)}   ${p.t}", 16, Cx.Mint, 650, lines = 3)
                if (!p.d.isNullOrBlank()) CxLabel(p.d, 14, Cx.Mist, lines = 5)
            }
            CxLine("Watch live", icon = R.drawable.cx_play_fill, mod = cxAutoFocus()) { close(); watch(null) }
            val archive = (ch.int("archive") ?: 0) * Cx.DAY
            if (p != null && p.s < now && archive > 0 && now - p.s < archive) CxLine("Watch from start", icon = R.drawable.cx_clock_counter_clockwise) { close(); watch(p.s) }
            if (p == null || p.e > now) {
                val rec = recFor(recs, id, p?.s ?: now, p?.e ?: (now + 3600_000))
                CxLine(if (rec != null) "Cancel recording" else if (p == null) "Record one hour" else "Record programme", icon = R.drawable.cx_record) {
                    close()
                    scope.launch { toggleRecording(ctx, id, p ?: Prog(now, now + 3600_000, ch.str("name") ?: "", null), rec) }
                }
            }
            CxLine(if (favourite) "Remove from favorites" else "Add to favorites", icon = R.drawable.cx_heart) {
                Store.saveTv(mapOf("favorites" to if (favourite) favs - id else favs + id)); close()
            }
            if (p == null && !inGuide) CxLine("Programme guide", icon = R.drawable.cx_calendar_dots) { close(); GuideStart.channel = id; nav.navigate(Routes.guide(g)) }
            CxLine("Channel number", lineup.org.numberOf(id)?.toString() ?: "") { mode = "number" }
            CxLine("Match TV guide", ch.str("epgId") ?: ch.str("tvgId") ?: "") { mode = "match" }
            if (g != ALL || group == ALL) CxLine("Move to front") {
                val key = if (g == ALL) (ch.str("group") ?: "") else g
                val order = lineup.list(key).mapNotNull { it.str("id") }
                val all = (lineup.tvState.obj("channelOrder") ?: JsonObject(emptyMap())).toMutableMap<String, Any?>()
                all[key] = listOf(id) + (order - id)
                Store.saveTv(mapOf("channelOrder" to all)); close()
            }
            val chGroup = ch.str("group") ?: ""
            val hg = lineup.tvState.strs("hiddenGroups")
            if (chGroup.isNotBlank()) CxLine(if (chGroup in hg) "Show group" else "Hide group", chGroup) {
                Store.saveTv(mapOf("hiddenGroups" to if (chGroup in hg) hg - chGroup else hg + chGroup)); close()
            }
            val hidden = lineup.tvState.strs("hidden")
            CxLine(if (id in hidden) "Unhide" else "Hide channel") { Store.saveTv(mapOf("hidden" to if (id in hidden) hidden - id else hidden + id)); close() }
        }
    }
}
private fun matchGuide(id: String, epg: String?) = Store.scope.launch {
    runCatching { Http.request("PUT", "${Engine.BASE}/api/iptv/epg-map", jsonOf(id to epg)) }
    val t = System.currentTimeMillis()
    runCatching { GuideCache.load(listOf(id), t - 6 * 3600_000L, t + 30 * 3600_000L) }
}

// ---------------------------------------------------------------- the guide (Codex's Guide.kt)

@Composable
fun CodexGuideScreen(nav: NavHostController, startGroup: String) {
    val tv = LocalTv.current
    val lineup = rememberLineup() ?: return Box(Modifier.fillMaxSize().background(Cx.Ink)) { Loading("Loading the guide…") }
    val startCh = remember { GuideStart.channel.orEmpty() }
    val channels = remember(lineup, startGroup) {
        val g = lineup.list(startGroup)
        (if (g.isEmpty() || (startCh.isNotEmpty() && g.none { it.str("id") == startCh })) lineup.org.lists[ALL].orEmpty() else g).take(400)
    }
    var time by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var cursor by remember { mutableStateOf<Long?>(null) }
    val at = cursor ?: time
    val divisions = if (tv) 4 else 2
    val span = divisions * Cx.HALF_HOUR
    // Context before the cursor; every channel uses the same wall-clock scale.
    val from = at / (Cx.HALF_HOUR / 2) * (Cx.HALF_HOUR / 2) - if (tv) Cx.HALF_HOUR / 2 else 0
    val ids = remember(channels) { channels.mapNotNull { it.str("id") } }
    val v = rememberGuide(ids, minOf(at, time) - 6 * 3600_000L, maxOf(at, time) + 30 * 3600_000L)
    val initial = channels.indexOfFirst { it.str("id") == startCh }.coerceAtLeast(0)
    var selected by remember { mutableStateOf(channels.getOrNull(initial) ?: JsonObject(emptyMap())) }
    var option by remember { mutableStateOf<Pair<J, Prog?>?>(null) }
    var dates by remember { mutableStateOf(false) }
    v.hashCode()
    val programme = GuideCache.of(selected.str("id") ?: "").at(at)
    val rows = remember { LazyListState(initial) }
    val anchor = remember { FocusRequester() }
    val direct = startCh.isNotBlank()
    val left = if (tv) 144.dp else 72.dp
    val maxBack = (channels.maxOfOrNull { it.int("archive") ?: 0 } ?: 0).coerceIn(0, 7) * Cx.DAY
    fun shift(t: Long) { cursor = t.coerceIn(time - maxOf(maxBack, 6 * 3600_000L), time + 2 * Cx.DAY - 1) }
    LaunchedEffect(Unit) {
        if (direct && channels.isNotEmpty()) {
            rows.scrollToItem(initial)
            if (tv) { snapshotFlow { rows.layoutInfo.visibleItemsInfo.any { it.index == initial } }.first { it }; withFrameNanos {}; runCatching { anchor.requestFocus() } }
        }
        while (true) { delay(30000); time = System.currentTimeMillis() }
    }
    DisposableEffect(Unit) { onDispose { GuideStart.channel = null } }
    Column(Modifier.fillMaxSize().background(Cx.Ink).then(if (tv) Modifier else Modifier.statusBarsPadding())) {
        Row(Modifier.padding(horizontal = margin(), vertical = 10.dp), horizontalArrangement = Arrangement.spacedBy(if (tv) 10.dp else 6.dp), verticalAlignment = Alignment.CenterVertically) {
            CxAction(icon = R.drawable.cx_arrow_left, desc = "Back", small = !tv) { nav.popBackStack() }
            CxLabel(if (tv) "TV guide" else "Guide", if (tv) 24 else 20, Cx.Paper, 800, Modifier.weight(1f))
            CxAction(if (tv) cxClock(at, "EEE, d MMM") else "", R.drawable.cx_calendar_blank, desc = "Jump to day", small = true) { dates = true }
            CxAction(icon = R.drawable.cx_caret_left, desc = "Earlier", small = true) { shift(at - 3600000) }
            CxAction("Now", mod = cxAutoFocus(!direct), selected = cursor == null, small = true) { cursor = null }
            CxAction(icon = R.drawable.cx_caret_right, desc = "Later", small = true) { shift(at + 3600000) }
        }
        Row(Modifier.fillMaxWidth().background(Brush.horizontalGradient(listOf(Color(0xff1b393f), Cx.Ink))).padding(horizontal = margin(), vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(17.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.width(if (tv) 118.dp else 63.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                StationLogo(selected, Modifier.fillMaxWidth().height(if (tv) 67.dp else 47.dp))
                if (programme != null && programme.s <= time && time < programme.e) CxMeter(programme.fraction(time), Modifier.padding(top = 9.dp))
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                val name = selected.str("name") ?: ""
                CxLabel(if (programme != null) "${cxClock(programme.s)} – ${cxClock(programme.e)}    $name" else name, 13, Cx.Mint, 650)
                CxLabel(programme?.t ?: if (GuideCache.loading) "Loading guide…" else "No schedule available", if (tv) 22 else 17, Cx.Paper, 800)
                CxLabel(if (tv) programme?.d.orEmpty() else cxClock(at, "EEE, d MMM    HH:mm"), 13, Cx.Mist, mod = if (tv) Modifier.height(34.dp) else Modifier, lines = if (tv) 2 else 1)
            }
        }
        Row(Modifier.padding(horizontal = margin(), vertical = 8.dp)) {
            CxLabel(cxClock(at), 13, Cx.Mint, 800, Modifier.width(left))
            repeat(divisions) { i -> CxLabel(cxClock(from + Cx.HALF_HOUR * i), 12, Cx.Mist, 650, Modifier.weight(1f)) }
        }
        if (channels.isEmpty()) CxEmpty("Your TV guide", "Add a playlist to see programme times.", "Playlists") { nav.navigate("settings") }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth().padding(horizontal = margin())) {
            val width = maxWidth - left
            fun x(t: Long): Dp = width * ((t - from).toFloat() / span).coerceIn(0f, 1f)
            val shape = cardShape()
            LazyColumn(Modifier.fillMaxSize().pointerInput(Unit) {
                var distance = 0f
                detectHorizontalDragGestures(onDragStart = { distance = 0f }, onDragEnd = {
                    if (kotlin.math.abs(distance) > 32.dp.toPx()) shift(at + if (distance < 0) Cx.HALF_HOUR else -Cx.HALF_HOUR)
                }) { _, dx -> distance += dx }
            }, state = rows, contentPadding = PaddingValues(vertical = 5.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                itemsIndexed(channels, key = { _, c -> c.str("id")!! }) { index, c ->
                    val all = GuideCache.of(c.str("id")!!).also { v.hashCode() }
                    val slot = all.at(at)
                    val data = all.filter { it.e > from && it.s < from + span }
                    val active = c.str("id") == selected.str("id")
                    Row(Modifier.height(if (tv) 54.dp else 66.dp).then(if (index == initial) Modifier.focusRequester(anchor) else Modifier)
                        .semantics { contentDescription = (c.str("name") ?: "") + "  " + slot?.t.orEmpty() }
                        .onPreviewKeyEvent { e ->
                            if (e.type == KeyEventType.KeyDown && e.key in listOf(Key.DirectionRight, Key.DirectionLeft)) {
                                val next = if (e.key == Key.DirectionRight) all.firstOrNull { it.s > at } else all.lastOrNull { it.s < (slot?.s ?: at) }
                                shift(next?.let { it.s + 1 } ?: (at + if (e.key == Key.DirectionRight) Cx.HALF_HOUR else -Cx.HALF_HOUR))
                                true
                            } else false
                        }.cxPress({ selected = c; option = c to slot }, focus = { selected = c }, zoom = 1f)) {
                        Row(Modifier.width(left).fillMaxHeight().padding(end = 4.dp).background(if (active) Color(0xff274249) else Cx.Basalt, shape), verticalAlignment = Alignment.CenterVertically) {
                            StationLogo(c, Modifier.width(if (tv) 54.dp else 68.dp).height(40.dp))
                            if (tv) CxLabel(shortName(c), 12, Cx.Paper, 650, Modifier.weight(1f), 2)
                        }
                        Box(Modifier.weight(1f).fillMaxHeight().clipToBounds()) {
                            if (data.isEmpty()) Box(Modifier.fillMaxSize().background(Cx.Basalt.copy(.65f), shape).padding(12.dp)) {
                                CxLabel(if (tv) "No schedule" else shortName(c), 13, Cx.Mist)
                            }
                            data.forEach { p ->
                                val start = x(p.s)
                                val w = (x(p.e) - start - 3.dp).coerceAtLeast(1.dp)
                                val here = p == slot
                                val tile = if (here && active) Cx.Mint else if (here) Color(0xff244048) else Cx.Basalt
                                Box(Modifier.offset(x = start).width(w).fillMaxHeight().background(tile, shape)
                                    .then(if (tv) Modifier else Modifier.clickable { selected = c; cursor = if (here) cursor else p.s + 1; option = c to p }),
                                    contentAlignment = Alignment.CenterStart) {
                                    if (w >= 29.dp) CxLabel(p.t, 13, if (here && active) Cx.Ink else Cx.Paper, 650, Modifier.padding(horizontal = if (w > 70.dp) 10.dp else 4.dp), lines = 2)
                                }
                            }
                        }
                    }
                }
            }
            if (time in from until from + span) {
                val offset = left + x(time)
                Box(Modifier.offset(x = offset).width(1.dp).fillMaxHeight().background(Cx.Signal.copy(.68f)))
                Box(Modifier.offset(x = offset - 3.dp).size(7.dp).background(Cx.Signal, CircleShape))
            }
        }
    }
    if (dates) CxSheet("Jump to day", { dates = false }) {
        val back = (maxBack / Cx.DAY).toInt()
        for (i in -back..2) {
            val t = time + i * Cx.DAY
            CxLine(when (i) { 0 -> "Today"; 1 -> "Tomorrow"; -1 -> "Yesterday"; else -> cxClock(t, "EEEE") }, cxClock(t, "d MMMM"),
                mod = cxAutoFocus(i == 0), chosen = cxClock(t, "yyyyMMdd") == cxClock(at, "yyyyMMdd")) {
                if (i == 0) cursor = null else shift(t)
                dates = false
            }
        }
    }
    option?.let { (c, p) -> ChannelMenu(nav, c, p, lineup, startGroup, inGuide = true) { option = null } }
}

// ---------------------------------------------------------------- the switcher over the live player (Codex's ChannelSwitcher)

@Composable
fun ChannelSwitcher(list: List<J>, current: String, numberOf: (String) -> Int?, tune: (String) -> Unit, guide: () -> Unit, close: () -> Unit) {
    val tv = LocalTv.current
    val initial = list.indexOfFirst { it.str("id") == current }.coerceAtLeast(0)
    val state = rememberLazyListState((initial - 1).coerceAtLeast(0))
    val anchor = remember { FocusRequester() }
    val ids = remember(list) { list.take(400).mapNotNull { it.str("id") } }
    val v = rememberGuide(ids)
    val now = rememberNow()
    var clock by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(Unit) { while (isActive) { delay(15000); clock = System.currentTimeMillis() } }
    Dialog(close, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        com.kolnoa.app.ui.BareWindow()
        LaunchedEffect(Unit) { if (tv) { withFrameNanos {}; runCatching { anchor.requestFocus() } } }
        Box(Modifier.fillMaxSize().clickable(remember { MutableInteractionSource() }, null) { close() }
            .background(Brush.verticalGradient(listOf(Cx.Clear, Cx.Ink.copy(.86f), Cx.Ink))), contentAlignment = Alignment.BottomCenter) {
            Column(Modifier.fillMaxWidth().cxBlock().navigationBarsPadding().padding(bottom = 16.dp)) {
                Row(Modifier.padding(horizontal = margin()), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    CxLabel("On now", 22, Cx.Paper, 800, Modifier.weight(1f))
                    CxLabel(cxClock(clock), 14, Cx.Paper, 650)
                    CxAction("TV guide", R.drawable.cx_calendar_dots, small = true) { close(); guide() }
                    CxAction(icon = R.drawable.cx_x, desc = "Close", small = true, click = close)
                }
                LazyRow(state = state, contentPadding = PaddingValues(horizontal = margin(), vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    itemsIndexed(list, key = { _, c -> c.str("id")!! }) { i, c ->
                        val id = c.str("id")!!
                        val active = id == current
                        val listings = GuideCache.of(id).also { v.hashCode() }
                        val programme = listings.at(now)
                        val upcoming = listings.firstOrNull { it.s > now }
                        Column(Modifier.width(189.dp).then(if (i == initial) Modifier.focusRequester(anchor) else Modifier)
                            .semantics { contentDescription = (c.str("name") ?: "") + (numberOf(id)?.let { ", $it" } ?: "") }
                            .cxPress({ if (!active) tune(id); close() }, zoom = 1.025f).background(if (active) Color(0xff1b393f) else Cx.Basalt)) {
                            Box(Modifier.fillMaxWidth().height(82.dp)) {
                                StationLogo(c, Modifier.fillMaxSize(), true)
                                if (active) Box(Modifier.padding(8.dp).size(8.dp).background(Cx.Signal, CircleShape))
                                if (programme != null) CxMeter(programme.fraction(now), Modifier.align(Alignment.BottomCenter))
                            }
                            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                                CxLabel(((numberOf(id)?.let { "$it  " } ?: "") + shortName(c)), 12, if (active) Cx.Mint else Cx.Mist, 650)
                                CxLabel(programme?.t ?: "No schedule", 14, Cx.Paper, 800)
                                CxLabel(upcoming?.let { cxClock(it.s) + "   " + it.t }.orEmpty(), 12, Cx.Mist)
                            }
                        }
                    }
                }
            }
        }
    }
}
