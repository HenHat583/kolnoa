package com.kolnoa.app.ui.screens

import android.view.KeyEvent as AKey
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.layout
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.*
import com.kolnoa.app.ui.bob.Fonts
import com.kolnoa.app.ui.bob.Guide
import com.kolnoa.app.ui.bob.GuideArt
import com.kolnoa.app.ui.bob.GuideView
import com.kolnoa.app.ui.bob.GuideWay
import com.kolnoa.app.ui.bob.Live
import com.kolnoa.app.ui.bob.Theme
import com.kolnoa.app.ui.bob.TileArt
import com.kolnoa.app.ui.bob.UI
import com.kolnoa.app.ui.bob.guideTimeAt
import com.kolnoa.app.ui.bob.guideTimes
import com.kolnoa.app.ui.bob.span
import kotlinx.coroutines.delay
import androidx.compose.ui.focus.onFocusChanged
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

// Live TV as BobTV has it (github.com/BenYak1/BobTV, the same author's app): its pages, laid out with its numbers, around its
// own drawing code (ui/bob). Kolnoa's own parts stay: favourites, recently watched, channel numbers, catch-up and recording.

// ---------------------------------------------------------------- BobTV's design numbers in Compose

/** Design px (1920-wide TV, half-dp phone) as dp. */
@Composable fun bd(v: Number): Dp = with(LocalDensity.current) { UI.pf(v).toDp() }
/** Design px as a font size. */
@Composable fun bs(v: Number): TextUnit = with(LocalDensity.current) { (UI.pf(v) / fontScale).toDp().value.sp }
val bobSans = FontFamily(Fonts.sans)
val bobMedium = FontFamily(Fonts.medium)
val bobBold = FontFamily(Fonts.bold)
val bobBlack = FontFamily(Fonts.black)
fun c(v: Int) = Color(v)
/** BobTV's focus: 170 ms, decelerating (DecelerateInterpolator(1.4)). */
private val decel = Easing { 1f - Math.pow(1.0 - it, 2.8).toFloat() }
private const val HOUR = 3600_000L

/** Keeps [Guide] filled for [ids] (now back to [back], two days on); its version, to draw again. */
@Composable
fun rememberGuideFeed(ids: List<String>, back: Long = HOUR): Int {
    var v by remember { mutableIntStateOf(Guide.version) }
    LaunchedEffect(ids, back) {
        var n = 0
        while (isActive) {
            if (ids.isNotEmpty()) {
                val t = System.currentTimeMillis()
                runCatching { Store.epg(ids, t - back, t + 48 * HOUR) }.getOrNull()?.let { Guide.take(it, ids); v = Guide.version }
            }
            // (pictures come a little after the first answer: the engine asks FreeTV then)
            delay(if (n++ < 2) 12_000 else 60_000)
        }
    }
    return v
}

/** Goes up every 20 s: the bars under the tiles move on. */
@Composable
fun rememberMinute(): Int {
    var t by remember { mutableIntStateOf(0) }
    LaunchedEffect(Unit) { while (isActive) { delay(20_000); t++ } }
    return t
}

/** One channel's tile (BobTV's ChannelTile): drawn by [TileArt]; the remote brings it 7 % closer. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun BobTile(art: TileArt, current: Boolean, redraw: Int, modifier: Modifier, onClick: () -> Unit, onMenu: (() -> Unit)? = null, interaction: MutableInteractionSource = rememberInteraction(), onFocus: () -> Unit = {}, number: Int? = null) {
    val focused by interaction.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) onFocus() }
    val s by animateFloatAsState(if (focused) 1.07f else 1f, tween(170, easing = decel), label = "tile")
    var held by remember { mutableStateOf(false) } // a long OK opened the menu: its release must not also watch
    Canvas(
        modifier.graphicsLayer { scaleX = s; scaleY = s; clip = false }
            .onPreviewKeyEvent { e ->
                val k = e.nativeKeyEvent
                when {
                    onMenu == null -> false
                    e.type == KeyEventType.KeyDown && k.keyCode == AKey.KEYCODE_MENU -> { onMenu(); true }
                    e.type == KeyEventType.KeyDown && (k.keyCode == AKey.KEYCODE_DPAD_CENTER || k.keyCode == AKey.KEYCODE_ENTER) && k.repeatCount == 1 -> { held = true; onMenu(); true }
                    e.type == KeyEventType.KeyDown && k.repeatCount > 1 && (k.keyCode == AKey.KEYCODE_DPAD_CENTER || k.keyCode == AKey.KEYCODE_ENTER) -> true
                    else -> false
                }
            }
            .combinedClickable(interactionSource = interaction, indication = null, onLongClick = onMenu, onClick = { if (held) held = false else onClick() })
            .semantics { contentDescription = art.ch.name + (number?.let { ", $it" } ?: "") }, // (BobTV draws no number: it is told)
    ) {
        redraw.hashCode()
        drawIntoCanvas { art.draw(it.nativeCanvas, size.width.toInt(), size.height.toInt(), focused, current) }
    }
}

/** A pill as BobTV's (TV): ghost, lit violet when it is the one chosen, white under the remote. */
@Composable
fun BobPill(label: String, active: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, h: Int = 52, padH: Int = 26, text: Int = 23,
            family: FontFamily = bobMedium, idleBg: Int = 0x1AFFFFFF, activeBg: Int = 0xFF8B7CFF.toInt(), idleFg: Int = if (active) 0xFFFFFFFF.toInt() else Theme.NAV,
            icon: Boolean = false, interaction: MutableInteractionSource = rememberInteraction()) {
    val focused by interaction.collectIsFocusedAsState()
    val s by animateFloatAsState(if (focused) 1.08f else 1f, tween(170, easing = decel), label = "pill")
    val bg = when { focused -> c(Theme.FG); active && activeBg != 0 -> c(activeBg); else -> c(idleBg) }
    val fg = if (focused) c(Theme.BG) else c(idleFg)
    val radius = bd(h / 2)
    Row(
        modifier.graphicsLayer { scaleX = s; scaleY = s }.height(bd(h)).clip(RoundedCornerShape(radius)).background(bg)
            .clickable(interaction, null, onClick = onClick).padding(horizontal = bd(padH)),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon) { GuideIcon(fg, bd(30)); Spacer(Modifier.width(bd(12))) }
        Text(label, color = fg, fontSize = bs(text), fontFamily = family, maxLines = 1)
    }
}

/** BobTV's guide icon: three channels, their programmes of different lengths. */
@Composable
fun GuideIcon(color: Color, size: Dp) = Canvas(Modifier.size(size)) {
    val k = this.size.width / 24f
    for ((n, cut) in floatArrayOf(13.5f, 9f, 15f).withIndex()) {
        val y = 4.2f + n * 5.6f
        drawRoundRect(color, Offset(3f * k, y * k), Size((cut - 0.8f - 3f) * k, 4.2f * k), CornerRadius(1.3f * k))
        drawRoundRect(color, Offset((cut + 0.8f) * k, y * k), Size((21f - cut - 0.8f) * k, 4.2f * k), CornerRadius(1.3f * k))
    }
}

/** A phone chip as BobTV's: white when chosen. */
@Composable
fun PhoneChip(label: String, on: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier, bg: Color? = null, fg: Color? = null, dot: Boolean = false) {
    Row(
        modifier.height(34.dp).clip(RoundedCornerShape(16.dp)).background(bg ?: if (on) c(Theme.FG) else Color(0x1FFFFFFF)).clickable(onClick = onClick).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (dot) { Box(Modifier.size(7.dp).clip(CircleShape).background(c(GuideView.LIVE_RED))); Spacer(Modifier.width(7.dp)) }
        Text(label, color = fg ?: if (on) c(Theme.BG) else c(Theme.FG2), fontSize = 13.sp, fontFamily = bobMedium, maxLines = 1)
    }
}

/** The row the remote is on stays the first one in sight, as BobTV's pages scroll. */
@OptIn(ExperimentalFoundationApi::class)
private fun topRow(lead: Float) = object : BringIntoViewSpec {
    override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float = offset - lead
}

private fun groupName(g: String) = when (g) { ALL -> "All"; FAV -> "Favorites"; RECENT -> "Recently watched"; else -> g }

/** The channels of a page, ready for the drawn views. */
private class Tiles {
    val arts = HashMap<String, TileArt>()
    var redraw by mutableIntStateOf(0)
    fun of(c: J): TileArt { val id = c.str("id")!!; return arts.getOrPut(id) { TileArt(Live.of(c)) { redraw++ } } }
}

/** Watch, programmes, number, favourite: a long press, a long OK or the Menu key on a channel. */
@Composable
private fun ChannelOptions(c: J, org: Organized, st: AppState, onWatch: () -> Unit, onGuide: () -> Unit, onNumber: () -> Unit, onDismiss: () -> Unit) {
    val id = c.str("id")!!
    val favs = st.tv.strs("favorites")
    val num = org.numberOf(id)
    PickerDialog(c.str("name") ?: "", listOf(null to listOf(
        TrackChoice("Watch", "Live now", false, Icons.Rounded.PlayArrow) { onDismiss(); onWatch() },
        TrackChoice("Programmes", if ((c.int("archive") ?: 0) > 0) "Today's guide · earlier ones from the archive" else "Today's guide · record what's coming", false, Icons.Rounded.CalendarMonth) { onDismiss(); onGuide() },
        TrackChoice("Channel number", num?.let { "Now $it · the number keys jump to it" } ?: "The number keys jump to it", false, Icons.Rounded.Dialpad) { onDismiss(); onNumber() },
        TrackChoice(if (id in favs) "Remove from favourites" else "Add to favourites", "", false, if (id in favs) Icons.Rounded.Star else Icons.Rounded.StarBorder) {
            onDismiss(); Store.saveTv(mapOf("favorites" to if (id in favs) favs.filter { it != id } else favs + id))
        },
    ))) { onDismiss() }
}

/** Wider than its place by [d] at both sides (a header over the whole width of a padded grid). */
fun Modifier.bleed(d: Dp) = this.layout { m, k ->
    val e = d.roundToPx() * 2
    val p = m.measure(k.copy(minWidth = k.minWidth + e, maxWidth = if (k.hasBoundedWidth) k.maxWidth + e else k.maxWidth))
    layout(p.width - e, p.height) { p.place(-e / 2, 0) }
}

// ---------------------------------------------------------------- the channels

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun BobLiveScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
    val ctx = LocalContext.current
    UI.init(ctx, tv)
    var channels by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(st.sources) { channels = runCatching { ChannelCache.get() }.getOrDefault(emptyList()) }
    if (st.sources.isEmpty()) {
        Empty("No playlists yet", "Add your IPTV playlist (M3U link or Xtream account) in Settings.", Modifier.padding(top = 80.dp)) {
            KButton("Open Settings", { nav.navigate("settings") }, primary = true)
        }
        return
    }
    val all = channels ?: return Loading("Loading channels…")
    val org = remember(all, st.tv, st.profile) { organize(all, st.tv, st.profile?.bool("kids") == true) }
    val groups = remember(org) { listOfNotNull(ALL, FAV.takeIf { org.lists[FAV]!!.isNotEmpty() }, RECENT.takeIf { org.lists[RECENT]!!.isNotEmpty() }) + org.groups }
    var group by rememberSaveable { mutableStateOf(ALL) }
    if (group !in groups) group = ALL
    val list = org.lists[group] ?: emptyList()
    val ids = remember(list) { list.take(300).mapNotNull { it.str("id") } }
    val v = rememberGuideFeed(ids)
    val minute = rememberMinute()
    val tiles = remember { Tiles() }
    LaunchedEffect(v, minute) { for (a in tiles.arts.values) a.programme(); tiles.redraw++ }
    val last = st.tv.strs("recent").firstOrNull()
    val open = { c: J ->
        val id = c.str("id")!!
        Store.saveTv(mapOf("recent" to (listOf(id) + st.tv.strs("recent").filter { it != id }).take(30)))
        nav.navigate(Routes.watch(id, group))
    }
    var optionsFor by remember { mutableStateOf<J?>(null) }
    var guideFor by remember { mutableStateOf<J?>(null) }
    var numberFor by remember { mutableStateOf<J?>(null) }
    optionsFor?.let { cc -> ChannelOptions(cc, org, st, { open(cc) }, { guideFor = cc }, { numberFor = cc }) { optionsFor = null } }
    numberFor?.let { cc -> NumberDialog(cc, org.numberOf(cc.str("id")!!), st.tv) { numberFor = null } }
    guideFor?.let { cc -> ProgrammeDialog(cc, onWatch = { from -> guideFor = null; nav.navigate(Routes.watch(cc.str("id")!!, group, from)) }) { guideFor = null } }
    val place = rememberPlace()
    // (the first time: the remote on the channel watched last, as BobTV starts)
    var placed by remember { mutableStateOf(false) } // (each time the wall comes back: on the channel just watched)
    val first = remember { FocusRequester() }
    var inGrid by remember { mutableStateOf(false) }
    val startAt = list.indexOfFirst { it.str("id") == last }.coerceAtLeast(0)
    if (tv) LaunchedEffect(list.isNotEmpty()) { if (!placed && list.isNotEmpty()) { repeat(30) { withFrameNanos {}; if (runCatching { first.requestFocus() }.getOrDefault(false)) {
        placed = true
        // (back from the player Android gives the remote to the side menu a moment later, when the guide view that held it goes: back onto the channel)
        repeat(8) { delay(100); if (!inGrid) runCatching { first.requestFocus() } }
        return@LaunchedEffect
    } } } }

    if (tv) {
        // ---- TV: the 1920x1080 design, under Kolnoa's side menu (BobTV's top bar is not there: everything is 84 px higher)
        val x0 = 24
        BoxWithConstraints(Modifier.fillMaxSize().background(Brush.linearGradient(listOf(c(Theme.GLOW), c(Theme.BG), c(Theme.BG))))) {
            val widthPx = with(LocalDensity.current) { maxWidth.toPx() } / UI.scale
            val cols = 6
            val gap = 26
            val cellW = ((widthPx - x0 - 80 - gap * (cols - 1)) / cols).toInt()
            val cellH = cellW * 9 / 16 + TileArt.NAME
            Column(Modifier.fillMaxSize()) {
                Row(Modifier.padding(start = bd(x0), top = bd(56)).height(bd(72)), verticalAlignment = Alignment.CenterVertically) {
                    Text("Live TV", color = Color.White, fontSize = bs(56), fontFamily = bobBlack, letterSpacing = (-0.027).em, maxLines = 1)
                    Spacer(Modifier.width(bd(40)))
                    BobPill("TV guide", false, { nav.navigate(Routes.guide(group)) }, h = 64, padH = 34, text = 27, family = bobBold, idleBg = Theme.GUIDE_BUTTON, idleFg = 0xFFFFFFFF.toInt(), icon = true)
                }
                LazyRow(Modifier.padding(top = bd(0)).height(bd(52 + 28)), contentPadding = PaddingValues(horizontal = bd(x0), vertical = bd(14)), horizontalArrangement = Arrangement.spacedBy(bd(12))) {
                    itemsIndexed(groups) { _, g -> BobPill(groupName(g), g == group, { group = g }) }
                    item { Spacer(Modifier.width(bd(18))); BobPill("Playlists", false, { nav.navigate("settings") }, idleFg = Theme.DIM) }
                }
                CompositionLocalProvider(LocalBringIntoViewSpec provides topRow(with(LocalDensity.current) { UI.pf(24) })) {
                    LazyVerticalGrid(
                        GridCells.Fixed(cols), Modifier.fillMaxSize().clipToBounds().onFocusChanged { inGrid = it.hasFocus }, rememberLazyGridState(maxOf(0, startAt / cols * cols)),
                        contentPadding = PaddingValues(start = bd(x0), end = bd(80), top = bd(24), bottom = bd(60)),
                        horizontalArrangement = Arrangement.spacedBy(bd(gap)), verticalArrangement = Arrangement.spacedBy(bd(28)),
                    ) {
                        items(list, key = { it.str("id")!! }) { cc ->
                            val id = cc.str("id")!!
                            val i = rememberInteraction()
                            BobTile(tiles.of(cc), id == last, tiles.redraw, Modifier.fillMaxWidth().height(bd(cellH)).comesBack(i).then(place.tile(id))
                                .then(if (list.getOrNull(startAt) === cc) Modifier.focusRequester(first) else Modifier),
                                { open(cc) }, { optionsFor = cc }, i, { place.on(id) }, org.numberOf(id))
                        }
                        if (list.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Text("The channels didn't load", color = c(Theme.DIM), fontSize = bs(26), fontFamily = bobMedium) }
                    }
                }
            }
        }
    } else {
        // ---- phone: BobTV's "Live TV" page (PLivePage)
        BoxWithConstraints(Modifier.fillMaxSize().background(c(Theme.BG))) {
            val cell = (maxWidth - 32.dp - 10.dp * 2) / 3
            val h = cell * 9 / 16 + (TileArt.NAME / 2).dp
            LazyVerticalGrid(GridCells.Fixed(3), Modifier.fillMaxSize(), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Column(Modifier.bleed(16.dp)) {
                        Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
                        Box(Modifier.fillMaxWidth().height(56.dp)) {
                            Text("Live TV", Modifier.align(Alignment.BottomStart).padding(start = 16.dp, bottom = 8.dp), color = Color.White, fontSize = 26.sp, fontFamily = bobBlack, letterSpacing = (-0.02).em)
                        }
                        LazyRow(contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 6.dp)) {
                            item { PhoneChip("TV guide", false, { nav.navigate(Routes.guide(group)) }, Modifier.padding(end = 8.dp), bg = c(Theme.GUIDE_BUTTON), fg = Color.White) }
                            itemsIndexed(groups) { n, g -> PhoneChip(groupName(g), g == group, { group = g }, Modifier.padding(start = if (n == 0) 0.dp else 8.dp)) }
                            item { PhoneChip("Playlists", false, { nav.navigate("settings") }, Modifier.padding(start = 18.dp)) }
                        }
                    }
                }
                items(list, key = { it.str("id")!! }) { cc ->
                    BobTile(tiles.of(cc), false, tiles.redraw, Modifier.fillMaxWidth().height(h), { open(cc) }, { optionsFor = cc }, number = org.numberOf(cc.str("id")!!))
                }
                if (list.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Text("The channels didn't load", Modifier.padding(top = 12.dp), color = c(Theme.BODY), fontSize = 14.sp, fontFamily = bobMedium) }
            }
        }
    }
}

// ---------------------------------------------------------------- the guide

/** What the programme looked at is: its name, where and when, and a word about it (BobTV's GuideHead). */
@Composable
fun BobGuideHead(ch: Live.Channel?, i: Guide.Item?, phone: Boolean, modifier: Modifier = Modifier) {
    if (ch == null) return
    val now = System.currentTimeMillis()
    val title = i?.title ?: ch.name
    val where = if (i == null) "Live now" else ch.name + "  ·  " + span(i) + when {
        i.from <= now && now < i.to -> "  ·  " + maxOf(1, (i.to - now + 60_000 - 1) / 60_000) + " min left"
        else -> "  ·  " + (i.to - i.from) / 60_000 + " min"
    }
    val about = if (i == null) Guide.line(ch.id) else i.about
    Column(modifier) {
        Text(title, color = Color.White, fontSize = bs(if (phone) 36 else 44), fontFamily = bobBlack, letterSpacing = (-0.02).em, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(where, Modifier.padding(top = bd(10)), color = c(Theme.NAV), fontSize = bs(25), fontFamily = bobMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (about.isNotEmpty()) Text(about, Modifier.padding(top = bd(12)), color = c(Theme.DIM), fontSize = bs(if (phone) 25 else 24), fontFamily = bobSans, maxLines = 2, overflow = TextOverflow.Ellipsis,
            style = TextStyle(textDirection = TextDirection.Content))
    }
}

/** What OK (or a tap) on a programme does in Kolnoa: on now = watch, before = catch-up, later = record or cancel. */
private suspend fun chooseProgramme(ctx: android.content.Context, ch: Live.Channel, i: Guide.Item?, watch: (from: Long?) -> Unit) {
    val now = System.currentTimeMillis()
    val archive = (ch.j.int("archive") ?: 0) * 86_400_000L
    when {
        i == null || (i.from <= now && now < i.to) -> watch(null)
        i.to <= now -> if (archive > 0 && i.from >= now - archive) watch(i.from) else watch(null)
        else -> {
            val recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(emptyList())
            toggleRecording(ctx, ch.id, Prog(i.from, i.to, i.title, i.wall, i.about), recFor(recs, ch.id, i.from, i.to))
        }
    }
}

@Composable
fun BobGuideScreen(nav: NavHostController, startGroup: String) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    UI.init(ctx, tv)
    var all by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(Unit) { all = runCatching { ChannelCache.get() }.getOrDefault(emptyList()) }
    val chans = all ?: return Box(Modifier.fillMaxSize().background(c(Theme.BG))) { Loading("Loading the guide…") }
    val org = remember(chans, st.tv, st.profile) { organize(chans, st.tv, st.profile?.bool("kids") == true) }
    val groups = remember(org) { listOfNotNull(ALL, FAV.takeIf { org.lists[FAV]!!.isNotEmpty() }, RECENT.takeIf { org.lists[RECENT]!!.isNotEmpty() }) + org.groups }
    var group by rememberSaveable { mutableStateOf(startGroup.takeIf { it in groups } ?: ALL) }
    val list = (org.lists[group]?.takeIf { it.isNotEmpty() } ?: org.lists[ALL] ?: emptyList()).take(300)
    val ids = remember(list) { list.mapNotNull { it.str("id") } }
    val back = remember(list) { maxOf(HOUR, minOf(24 * HOUR, (list.maxOfOrNull { it.int("archive") ?: 0 } ?: 0) * 86_400_000L)) }
    val v = rememberGuideFeed(ids, back)
    var columns by remember { mutableStateOf(GuideWay.columns(ctx)) }
    var looked by remember { mutableStateOf<Pair<Live.Channel, Guide.Item?>?>(null) }
    var timeAt by remember { mutableStateOf(0L to true) }
    var asked by remember { mutableStateOf<Pair<Live.Channel, Guide.Item>?>(null) }
    var optionsFor by remember { mutableStateOf<J?>(null) }
    var numberFor by remember { mutableStateOf<J?>(null) }
    var progFor by remember { mutableStateOf<J?>(null) }
    val last = st.tv.strs("recent").firstOrNull() ?: ""
    val watch = { ch: Live.Channel, from: Long? -> nav.navigate(Routes.watch(ch.id, group, from)) }
    optionsFor?.let { cc -> ChannelOptions(cc, org, st, { watch(Live.of(cc), null) }, { progFor = cc }, { numberFor = cc }) { optionsFor = null } }
    numberFor?.let { cc -> NumberDialog(cc, org.numberOf(cc.str("id")!!), st.tv) { numberFor = null } }
    progFor?.let { cc -> ProgrammeDialog(cc, onWatch = { from -> progFor = null; watch(Live.of(cc), from) }) { progFor = null } }
    asked?.let { (ch, i) ->
        // (a phone: what a programme is that isn't on now, and what can be done with it)
        val now = System.currentTimeMillis()
        val archive = (ch.j.int("archive") ?: 0) * 86_400_000L
        val choices = buildList {
            add(TrackChoice("Watch ${ch.name} now", "Live", false, Icons.Rounded.PlayArrow) { asked = null; watch(ch, null) })
            if (i.to <= now && archive > 0 && i.from >= now - archive) add(TrackChoice("Watch from the start", span(i), false, Icons.Rounded.History) { asked = null; watch(ch, i.from) })
            if (i.from > now) add(TrackChoice("Record", span(i), false, Icons.Rounded.FiberManualRecord) { asked = null; scope.launch { chooseProgramme(ctx, ch, i) { } } })
        }
        PickerDialog(i.title, listOf((ch.name + "  ·  " + span(i) + "  ·  " + (i.to - i.from) / 60_000 + " min" + (if (i.about.isEmpty()) "" else "\n\n" + i.about)) to choices)) { asked = null }
    }
    val chFor = remember(list) { list.associate { it.str("id")!! to it } }
    var guideView by remember { mutableStateOf<GuideView?>(null) }
    val channels = remember(list) { list.map { Live.of(it) } }
    LaunchedEffect(guideView, channels) { guideView?.show(channels, last) }
    LaunchedEffect(guideView, v) { guideView?.fresh() }
    val barFocus = remember { FocusRequester() }
    val guideBox = @Composable { m: Modifier ->
        AndroidView({ cx ->
            GuideView(cx, !tv).also { g ->
                g.columns = columns
                g.archive = { (it.j.int("archive") ?: 0) * 86_400_000L }
                g.look = { ch, i -> looked = ch to i }
                g.timed = { t, live -> timeAt = t to live }
                g.open = { watch(it, null) }
                g.choose = { ch, i -> scope.launch { chooseProgramme(ctx, ch, i) { f -> watch(ch, f) } } }
                g.menu = { ch, _ -> chFor[ch.id]?.let { optionsFor = it } }
                if (!tv) g.ask = { ch, i -> asked = ch to i }
                if (tv) g.leave = { runCatching { barFocus.requestFocus() } }
                guideView = g
            }
        }, m, update = { it.columns = columns })
    }
    LaunchedEffect(guideView) { if (tv) { delay(120); guideView?.requestFocus() } }
    val times = remember { guideTimes() }
    val timeLit = guideTimeAt(times.map { it.second }, timeAt.first, timeAt.second)

    if (tv) {
        val x0 = 24
        Box(Modifier.fillMaxSize().background(c(Theme.BG))) {
            AndroidView({ cx -> GuideArt(cx, Theme.BG, true) }, Modifier.align(Alignment.TopEnd).offset(y = -bd(84)).width(bd(860)).height(bd(404)), update = { it.show(looked?.second?.pic ?: "") })
            BobGuideHead(looked?.first, looked?.second, false, Modifier.padding(start = bd(x0), top = bd(48)).width(bd(1080)).height(bd(176)))
            LazyRow(Modifier.padding(top = bd(234 - 14)).height(bd(52 + 28)), contentPadding = PaddingValues(horizontal = bd(x0), vertical = bd(14))) {
                item { BobPill("Horizontal", !columns, { columns = false; GuideWay.set(ctx, false) }, Modifier.focusRequester(barFocus)) }
                item { Spacer(Modifier.width(bd(12))); BobPill("Vertical", columns, { columns = true; GuideWay.set(ctx, true) }) }
                itemsIndexed(times) { n, (name, to) -> Spacer(Modifier.width(bd(if (n == 0) 36 else 12))); BobPill(name, n == timeLit, { guideView?.jump(to); guideView?.requestFocus() }) }
                itemsIndexed(groups) { n, g -> Spacer(Modifier.width(bd(if (n == 0) 36 else 12))); BobPill(if (g == ALL) "All channels" else groupName(g), g == group, { group = g }) }
            }
            guideBox(Modifier.padding(start = bd(x0), top = bd(316)).fillMaxSize())
        }
    } else {
        Column(Modifier.fillMaxSize().background(c(Theme.BG))) {
            Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            Box(Modifier.fillMaxWidth().height(56.dp)) {
                Text("TV guide", Modifier.align(Alignment.BottomStart).padding(start = 16.dp, bottom = 8.dp), color = Color.White, fontSize = 26.sp, fontFamily = bobBlack, letterSpacing = (-0.02).em)
                GuideTurn(columns, Modifier.align(Alignment.BottomEnd).padding(end = 16.dp, bottom = 6.dp).size(92.dp, 36.dp)) { columns = it; GuideWay.set(ctx, it) }
            }
            LazyRow(Modifier.height(52.dp), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 10.dp)) {
                item {
                    Row(Modifier.padding(end = 16.dp).clip(RoundedCornerShape(17.dp)).background(Color(0xFF14161D))) {
                        times.forEachIndexed { n, (name, to) -> PhoneChip(name, false, { guideView?.jump(to) }, bg = if (n == timeLit) Color(0xFF2C303C) else Color.Transparent, fg = if (n == timeLit) Color.White else c(Theme.NAV), dot = to == 0L) }
                    }
                }
                itemsIndexed(groups) { _, g -> PhoneChip(groupName(g), g == group, { group = g }, Modifier.padding(end = 8.dp)) }
            }
            guideBox(Modifier.padding(start = 12.dp, top = 4.dp).weight(1f).fillMaxWidth())
        }
    }
}

/** Two little pictures of the guide, across and down: the one in use is lit (BobTV's GuideTurn). */
@Composable
private fun GuideTurn(down: Boolean, modifier: Modifier, turned: (Boolean) -> Unit) {
    Canvas(modifier.clickable { turned(!down) }.semantics { contentDescription = if (down) "Vertical guide, tap for horizontal" else "Horizontal guide, tap for vertical" }) {
        val w = size.width
        val h = size.height
        drawRoundRect(Color(0x1FFFFFFF), cornerRadius = CornerRadius(h / 2))
        val a = if (down) w / 2 else 0f
        val k = 3.dp.toPx()
        drawRoundRect(Color(0xFFF4F5F8), Offset(a + k, k), Size(w / 2 - 2 * k, h - 2 * k), CornerRadius(h / 2))
        val s = 16.dp.toPx()
        val u = 1.4.dp.toPx()
        for (i in 0..1) {
            val col = if ((i == 1) == down) c(Theme.BG) else c(Theme.NAV)
            val x = w * (0.25f + 0.5f * i) - s / 2
            val y = h / 2 - s / 2
            val t = (s - 2 * 2.dp.toPx()) / 3
            for (n in 0..2) {
                val o = n * (t + 2.dp.toPx())
                val cutAt = s * floatArrayOf(0.62f, 0.34f, 0.5f)[n]
                if (i == 0) {
                    drawRoundRect(col, Offset(x, y + o), Size(cutAt - u / 2, t), CornerRadius(u))
                    drawRoundRect(col, Offset(x + cutAt + u, y + o), Size(s - cutAt - u, t), CornerRadius(u))
                } else {
                    drawRoundRect(col, Offset(x + o, y), Size(t, cutAt - u / 2), CornerRadius(u))
                    drawRoundRect(col, Offset(x + o, y + cutAt + u), Size(t, s - cutAt - u), CornerRadius(u))
                }
            }
        }
    }
}
