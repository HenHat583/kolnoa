package com.kolnoa.app.ui.screens

import android.view.KeyEvent as AKey
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.kolnoa.app.data.*
import com.kolnoa.app.engine.Engine
import com.kolnoa.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.text.SimpleDateFormat
import java.util.*

/** One viewer id per app: the engine closes our previous channel before opening the next (providers cap connections). */
private val VIEWER = "app-" + UUID.randomUUID().toString().take(8)
private val HM = SimpleDateFormat("HH:mm", Locale.getDefault())
fun hm(ms: Long): String = HM.format(Date(ms))

data class Prog(val s: Long, val e: Long, val t: String, val w: String?, val d: String? = null)
internal fun progs(o: J?, id: String) = o?.objs(id)?.map { Prog(it.long("s") ?: 0, it.long("e") ?: 0, it.str("t") ?: "", it.str("w"), it.str("d")) } ?: emptyList()

internal fun recFor(recs: List<J>, id: String, s: Long, e: Long) =
    recs.firstOrNull { it.str("ch") == id && it.str("status") in setOf("scheduled", "recording") && (it.long("start") ?: 0) < e && s < (it.long("end") ?: 0) }

/** Record a future programme, or cancel its recording; says which in a toast. */
internal suspend fun toggleRecording(ctx: android.content.Context, id: String, p: Prog, rec: J?) {
    val msg = runCatching {
        if (rec != null) { Store.stopRecording(rec.str("id")!!); "Recording cancelled" }
        else { Store.record(id, p.t, p.s, p.e); "Will record “${p.t}” at ${hm(p.s)}" }
    }.getOrElse { it.message ?: "Couldn't set the recording" }
    android.widget.Toast.makeText(ctx, msg, android.widget.Toast.LENGTH_LONG).show()
}

// Xtream timeshift URLs want the provider's wall clock ("YYYY-MM-DD:HH-MM"): shift the guide's own wall time when known.
private fun wallOf(ms: Long, ref: Prog?): String {
    val utc = TimeZone.getTimeZone("UTC")
    val f = SimpleDateFormat("yyyy-MM-dd:HH-mm", Locale.US).apply { timeZone = utc }
    val base = ref?.w?.let { w -> runCatching { f.parse(w)!!.time + (ms - ref.s) }.getOrNull() } ?: (ms + TimeZone.getDefault().getOffset(ms))
    return f.format(Date(base))
}

@Composable
internal fun ChannelLogo(c: J, size: androidx.compose.ui.unit.Dp) {
    var bad by remember(c.str("logo")) { mutableStateOf(false) }
    Box(Modifier.size(size).clip(RoundedCornerShape(8.dp)).background(K.surface2), contentAlignment = Alignment.Center) {
        val logo = c.str("logo")
        if (!logo.isNullOrBlank() && !bad) AsyncImage(logo, null, Modifier.fillMaxSize().padding(3.dp), contentScale = ContentScale.Fit, onError = { bad = true })
        else Text((c.str("name") ?: "").take(2), color = K.muted, fontSize = 13.sp)
    }
}

/** The full-screen player's OSD (0.9.9) in the Live TV page's language: the logo on a lit 16:10 tile, the LIVE dot. */
@Composable
private fun LogoTile(c: J, width: androidx.compose.ui.unit.Dp, num: Int? = null, lit: Boolean = true) {
    val shape = RoundedCornerShape(if (width > 80.dp) 14.dp else 9.dp)
    Box(
        Modifier.width(width).aspectRatio(16f / 10f).clip(shape)
            .background(if (lit) Brush.radialGradient(listOf(K.accent.copy(alpha = 0.5f), Color(0xFF17141F))) else Brush.radialGradient(listOf(Color(0xFF2A2A34), Color(0xFF15151B))))
            .border(1.dp, Color.White.copy(alpha = 0.1f), shape),
        contentAlignment = Alignment.Center,
    ) {
        var bad by remember(c.str("logo")) { mutableStateOf(false) }
        val logo = c.str("logo")
        if (!logo.isNullOrBlank() && !bad) AsyncImage(logo, null, Modifier.fillMaxWidth(0.66f).fillMaxHeight(0.6f), contentScale = ContentScale.Fit, onError = { bad = true })
        else Text((c.str("name") ?: "").substringBefore("(").trim().take(3).uppercase(), color = Color(0xFFB9B6C9), fontSize = if (width > 80.dp) 22.sp else 12.sp, fontWeight = FontWeight.Bold)
        if (num != null) Text("$num", Modifier.align(Alignment.TopStart).padding(start = 8.dp, top = 5.dp), color = Color.White.copy(alpha = 0.75f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun LiveDot(size: androidx.compose.ui.unit.Dp = 7.dp, on: Boolean = true) =
    Box(Modifier.size(size).clip(RoundedCornerShape(50)).background(if (on) K.live else Color(0xFF8A8796)))

/** A glass panel lit by the accent, like the guide's hero. */
private fun Modifier.osdGlass(shape: androidx.compose.ui.graphics.Shape, border: Color = Color.White.copy(alpha = 0.1f)) =
    clip(shape).background(Color(0xE60E0D14)).background(Brush.linearGradient(listOf(K.accent.copy(alpha = 0.3f), K.accent.copy(alpha = 0.08f), Color.Transparent)))
        .border(1.dp, border, shape)

// ---------------------------------------------------------------- channel browser
// The channel wall (0.9.8, layout inspired by BobTV's Live TV): the groups as chips, the TV guide one press away beside the
// title, every channel a logo tile with its programme's progress, its name and what is on under it. OK / tap watches;
// Menu, a long OK or a long press: programmes and catch-up, the channel's number, favourite.
@Composable
fun LiveScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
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
    val groups = remember(org) { listOfNotNull(FAV.takeIf { org.lists[FAV]!!.isNotEmpty() }, RECENT.takeIf { org.lists[RECENT]!!.isNotEmpty() }, ALL) + org.groups }
    var group by rememberSaveableString(if (org.lists[FAV]!!.isNotEmpty()) FAV else ALL)
    val list = org.lists[group] ?: emptyList()
    var epg by remember { mutableStateOf<J?>(null) }
    LaunchedEffect(group, list.size) {
        while (isActive) {
            val ids = list.take(300).mapNotNull { it.str("id") }
            if (ids.isNotEmpty()) epg = runCatching { Store.epg(ids, System.currentTimeMillis() - 60_000, System.currentTimeMillis() + 4 * 3600_000) }.getOrNull()
            delay(60_000)
        }
    }
    val open = { c: J ->
        val id = c.str("id")!!
        Store.saveTv(mapOf("recent" to (listOf(id) + st.tv.strs("recent").filter { it != id }).take(30)))
        nav.navigate(Routes.watch(id, group))
    }
    val favs = st.tv.strs("favorites").toSet()
    val toggleFav = { c: J ->
        val id = c.str("id")!!
        Store.saveTv(mapOf("favorites" to if (id in favs) favs.filter { it != id } else favs.toList() + id))
    }

    var guideFor by remember { mutableStateOf<J?>(null) }
    var numberFor by remember { mutableStateOf<J?>(null) }
    var optionsFor by remember { mutableStateOf<J?>(null) }
    numberFor?.let { c -> NumberDialog(c, org.numberOf(c.str("id")!!), st.tv) { numberFor = null } }
    guideFor?.let { c ->
        ProgrammeDialog(c, onWatch = { from -> guideFor = null; nav.navigate(Routes.watch(c.str("id")!!, group, from)) }) { guideFor = null }
    }
    optionsFor?.let { c ->
        val id = c.str("id")!!
        val num = org.numberOf(id)
        PickerDialog(c.str("name") ?: "", listOf(null to listOf(
            TrackChoice("Watch", "Live now", false) { optionsFor = null; open(c) },
            TrackChoice("Programmes", if ((c.int("archive") ?: 0) > 0) "Today's guide · earlier ones from the archive" else "Today's guide · record what's coming", false) { optionsFor = null; guideFor = c },
            TrackChoice("Channel number", num?.let { "Now $it · the number keys jump to it" } ?: "The number keys jump to it", false) { optionsFor = null; numberFor = c },
            TrackChoice(if (id in favs) "Remove from favourites" else "Add to favourites", "", id in favs) { optionsFor = null; toggleFav(c) },
        ))) { optionsFor = null }
    }
    val now = System.currentTimeMillis()
    val onNow = list.count { c -> progs(epg, c.str("id")!!).any { it.s <= now && now < it.e } }
    val pad = if (tv) 28.dp else 12.dp
    val gridState = rememberLazyGridState()
    LaunchedEffect(group) { gridState.scrollToItem(0) }
    LazyVerticalGrid(
        GridCells.Adaptive(if (tv) 188.dp else 104.dp), Modifier.fillMaxSize(), gridState,
        contentPadding = PaddingValues(start = pad, end = pad, top = if (tv) 22.dp else 0.dp, bottom = 28.dp),
        horizontalArrangement = Arrangement.spacedBy(if (tv) 18.dp else 10.dp), verticalArrangement = Arrangement.spacedBy(if (tv) 20.dp else 14.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                if (!tv) Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                    Text("Live TV", color = K.text, fontSize = if (tv) 30.sp else 24.sp, fontWeight = FontWeight.Bold)
                    if (tv) GuideButton(onNow) { nav.navigate(Routes.guide(group)) }
                }
                if (!tv) GuideButton(onNow, Modifier.fillMaxWidth()) { nav.navigate(Routes.guide(group)) }
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(vertical = 6.dp)) {
                    items(groups) { g -> Chip(groupLabel(g), g == group, { group = g }) }
                }
            }
        }
        items(list, key = { it.str("id")!! }) { c ->
            val id = c.str("id")!!
            ChannelTile(c, org.numberOf(id), progs(epg, id), id in favs, { open(c) }, { optionsFor = c })
        }
        if (list.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Empty("No channels here") }
    }
}

@Composable
private fun rememberSaveableString(initial: String) = androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(initial) }

/** The way into the TV guide, beside the page's name: lit, with how many channels have something on now. */
@Composable
private fun GuideButton(onNow: Int, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier.focusRing(i, shape, 1.04f).clip(shape)
            .background(if (focused) Brush.linearGradient(listOf(K.text, K.text)) else Brush.linearGradient(listOf(K.accent.copy(alpha = 0.45f), K.accent.copy(alpha = 0.16f))))
            .border(1.dp, K.accent.copy(alpha = if (focused) 0f else 0.6f), shape)
            .clickable(interactionSource = i, indication = null, onClick = onClick).padding(horizontal = 18.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        val fg = if (focused) K.bg else K.text
        Icon(Icons.Filled.CalendarMonth, null, tint = fg, modifier = Modifier.size(24.dp))
        Column {
            Text("TV guide", color = fg, fontWeight = FontWeight.Bold, fontSize = 16.sp)
            Text(if (onNow > 0) "What's on now · $onNow channels" else "Every channel, now and later", color = fg.copy(alpha = 0.75f), fontSize = 12.sp, maxLines = 1)
        }
    }
}

/** A channel: its logo on a softly lit field (number, catch-up, favourite on it), the programme's progress, name, what's on. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun ChannelTile(c: J, num: Int?, guide: List<Prog>, fav: Boolean, onOpen: () -> Unit, onOptions: () -> Unit) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    val now = System.currentTimeMillis()
    val cur = guide.firstOrNull { it.s <= now && now < it.e }
    val shape = RoundedCornerShape(14.dp)
    var held by remember { mutableStateOf(false) } // a long OK opened the options: its release must not also watch
    Column(
        Modifier
            .onPreviewKeyEvent { e ->
                val k = e.nativeKeyEvent
                when {
                    e.type == KeyEventType.KeyDown && k.keyCode == AKey.KEYCODE_MENU -> { onOptions(); true }
                    e.type == KeyEventType.KeyDown && (k.keyCode == AKey.KEYCODE_DPAD_CENTER || k.keyCode == AKey.KEYCODE_ENTER) && k.repeatCount == 1 -> { held = true; onOptions(); true }
                    e.type == KeyEventType.KeyDown && k.repeatCount > 1 && (k.keyCode == AKey.KEYCODE_DPAD_CENTER || k.keyCode == AKey.KEYCODE_ENTER) -> true
                    else -> false
                }
            }
            .combinedClickable(interactionSource = i, indication = null, onLongClick = onOptions, onClick = { if (held) held = false else onOpen() })
            .semantics { contentDescription = (c.str("name") ?: "") + (cur?.let { ", now: ${it.t}" } ?: "") },
    ) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 10f).focusRing(i, shape, 1.06f).clip(shape)
                .background(if (focused) Brush.radialGradient(listOf(K.accent.copy(alpha = 0.55f), Color(0xFF17141F))) else Brush.radialGradient(listOf(Color(0xFF2A2A34), Color(0xFF15151B))))
                .border(1.dp, Color.White.copy(alpha = if (focused) 0.5f else 0.06f), shape),
            contentAlignment = Alignment.Center,
        ) {
            var bad by remember(c.str("logo")) { mutableStateOf(false) }
            val logo = c.str("logo")
            if (!logo.isNullOrBlank() && !bad) AsyncImage(logo, null, Modifier.fillMaxWidth(0.64f).fillMaxHeight(0.58f), contentScale = ContentScale.Fit, onError = { bad = true })
            else Text((c.str("name") ?: "").substringBefore("(").trim().take(3).uppercase(), color = Color(0xFFB9B6C9), fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Text(num?.toString() ?: "", Modifier.align(Alignment.TopStart).padding(start = 9.dp, top = 6.dp), color = Color.White.copy(alpha = 0.7f), fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            if (fav) Icon(Icons.Filled.Star, "Favourite", tint = K.star, modifier = Modifier.align(Alignment.TopEnd).padding(6.dp).size(16.dp))
            if ((c.int("archive") ?: 0) > 0) Icon(Icons.Filled.History, "Catch-up", tint = Color.White.copy(alpha = 0.7f), modifier = Modifier.align(Alignment.BottomEnd).padding(6.dp).size(15.dp))
        }
        Box(Modifier.padding(top = 8.dp, start = 2.dp, end = 2.dp).fillMaxWidth().height(3.dp).clip(RoundedCornerShape(2.dp)).background(Color.White.copy(alpha = 0.1f))) {
            if (cur != null) Box(Modifier.fillMaxWidth(((now - cur.s).toFloat() / (cur.e - cur.s)).coerceIn(0f, 1f)).fillMaxHeight().background(K.accent2))
        }
        Text(c.str("name") ?: "", Modifier.padding(top = 6.dp, start = 2.dp), color = K.text, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(cur?.t ?: (c.str("group") ?: ""), Modifier.padding(start = 2.dp), color = K.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Your own number for a channel (the number keys jump to it); empty = automatic. A channel that had it moves to the next free one. */
@Composable
fun NumberDialog(c: J, current: Int?, tvState: J, onDismiss: () -> Unit) {
    val id = c.str("id")!!
    val custom = tvState.obj("numbers")?.int(id)
    var text by remember { mutableStateOf(custom?.toString() ?: "") }
    val field = remember { FocusRequester() }
    val save = { setChannelNumber(tvState, id, text.toIntOrNull()?.takeIf { it > 0 }); onDismiss() }
    AlertDialog(
        onDismissRequest = onDismiss, containerColor = K.surface,
        title = { Text("Number for ${c.str("name")}", color = K.text) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Type a number: the remote's number keys will jump to this channel. Leave it empty for the automatic number${current?.let { " (now $it)" } ?: ""}.", color = K.muted, fontSize = 13.sp)
                OutlinedTextField(text, { v -> text = v.filter(Char::isDigit).take(5) }, Modifier.focusRequester(field), singleLine = true,
                    placeholder = { Text(current?.toString() ?: "") },
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(keyboardType = androidx.compose.ui.text.input.KeyboardType.Number, imeAction = androidx.compose.ui.text.input.ImeAction.Done),
                    keyboardActions = androidx.compose.foundation.text.KeyboardActions(onDone = { save() }))
            }
        },
        confirmButton = { KButton("Save", save, primary = true) },
        dismissButton = { KButton("Cancel", onDismiss) },
    )
    LaunchedEffect(Unit) { delay(80); runCatching { field.requestFocus() } }
}

/**
 * A channel's programmes, a day per section: past ones replay from the provider's archive (when it has one),
 * the current one plays live, future ones are recorded (or the recording cancelled) when picked.
 */
@Composable
fun ProgrammeDialog(c: J, onWatch: (from: Long?) -> Unit, onDismiss: () -> Unit) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    val id = c.str("id")!!
    val now = remember { System.currentTimeMillis() }
    val archiveFrom = now - (c.int("archive") ?: 0).coerceAtMost(7) * 86_400_000L
    var guide by remember { mutableStateOf<List<Prog>?>(null) }
    var recs by remember { mutableStateOf<List<J>>(emptyList()) }
    LaunchedEffect(id) {
        recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(emptyList())
        guide = runCatching { progs(Store.epg(listOf(id), minOf(archiveFrom, now - 3 * 3600_000), now + 24 * 3600_000), id) }.getOrDefault(emptyList())
    }
    val name = c.str("name") ?: "Guide"
    val g = guide
    if (g == null) return PickerDialog(name, listOf(null to listOf(TrackChoice("Loading the guide…", "", false) {})), onDismiss)
    if (g.isEmpty()) return PickerDialog(name, listOf(null to listOf(TrackChoice("Watch live", "No guide for this channel", true) { onWatch(null) })), onDismiss)
    val day = SimpleDateFormat("EEEE d MMM", Locale.getDefault())
    val sections = g.filter { it.e > now || it.s >= archiveFrom }.groupBy { day.format(Date(it.s)) }.map { (d, ps) ->
        d to ps.map { p ->
            val rec = recFor(recs, id, p.s, p.e)
            when {
                p.e <= now -> TrackChoice("⏪  ${hm(p.s)}  ${p.t}", "Watch from the start", false) { onWatch(p.s) }
                p.s <= now -> TrackChoice("▶  ${hm(p.s)}  ${p.t}", "On now · watch live", true) { onWatch(null) }
                else -> TrackChoice("${hm(p.s)}  ${p.t}", if (rec != null) "● Recording set · pick to cancel" else "Pick to record", false) {
                    scope.launch { toggleRecording(ctx, id, p, rec) }
                }
            }
        }
    }
    PickerDialog(name, sections, onDismiss)
}

// ---------------------------------------------------------------- full-screen live player
@Composable
fun LivePlayerScreen(nav: NavHostController, startCh: String, group: String, startFrom: Long? = null) {
    val st by Store.state.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    val tv = LocalTv.current
    val player = remember { Players.create(ctx) }
    DisposableEffect(Unit) { onDispose { player.release() } }
    Immersive()

    var all by remember { mutableStateOf<List<J>>(emptyList()) }
    LaunchedEffect(Unit) { all = runCatching { ChannelCache.get() }.getOrDefault(emptyList()) }
    val org = remember(all, st.tv) { organize(all, st.tv, st.profile?.bool("kids") == true) }
    var zapGroup by remember { mutableStateOf(group) }
    val zapList = org.lists[zapGroup]?.takeIf { it.isNotEmpty() } ?: org.lists[ALL] ?: emptyList()
    var chId by remember { mutableStateOf(startCh) }
    var lastCh by remember { mutableStateOf<String?>(null) }
    /** Switch channel; ↑↓ keep zapping in [g] (else the current group if the channel is in it, else All). The one left is the "last channel". */
    fun tune(id: String, g: String? = null) {
        zapGroup = g ?: zapGroup.takeIf { z -> org.lists[z]?.any { it.str("id") == id } == true } ?: ALL
        if (id != chId) { lastCh = chId; chId = id }
    }
    fun last() { lastCh?.let { tune(it) } }
    fun openGuide() = nav.navigate(Routes.guide(zapGroup))
    val ch = all.firstOrNull { it.str("id") == chId }
    val archive = (ch?.int("archive") ?: 0) > 0
    var from by remember(chId) { mutableStateOf(if (chId == startCh) startFrom else null) } // wall-clock ms when playing from the archive
    var error by remember { mutableStateOf<String?>(null) }
    // Bottom mini-guide after every zap; meanwhile ◀ ▶ browse what's on the other channels without switching (browse = channels away).
    var banner by remember { mutableStateOf(true) }
    var browse by remember { mutableIntStateOf(0) }
    LaunchedEffect(chId) { banner = true; browse = 0 }
    LaunchedEffect(banner, browse, chId) { if (banner) { delay(if (browse != 0) 8000 else 5000); banner = false; browse = 0 } }
    val zi = zapList.indexOfFirst { it.str("id") == chId }.coerceAtLeast(0)
    val shown = if (browse != 0 && zapList.isNotEmpty()) zapList[((zi + browse) % zapList.size + zapList.size) % zapList.size] else ch
    val shownId = shown?.str("id")
    var shownGuide by remember { mutableStateOf<List<Prog>>(emptyList()) }
    LaunchedEffect(shownId, browse != 0) {
        if (browse == 0 || shownId == null) return@LaunchedEffect
        shownGuide = emptyList()
        val t = System.currentTimeMillis()
        shownGuide = runCatching { progs(Store.epg(listOf(shownId), t - 60_000, t + 6 * 3600_000), shownId) }.getOrDefault(emptyList())
    }
    // What's watched is what the app opens on next time (and Recently watched): saved once the zapping settles.
    LaunchedEffect(chId) { delay(3000); Store.saveTv(mapOf("recent" to (listOf(chId) + Store.s.tv.strs("recent").filter { it != chId }).take(30))) }

    // ---- guide for the bar (a day back for catch-up)
    var guide by remember(chId) { mutableStateOf<List<Prog>>(emptyList()) }
    LaunchedEffect(chId) {
        while (isActive) {
            guide = runCatching { progs(Store.epg(listOf(chId), System.currentTimeMillis() - 24 * 3600_000, System.currentTimeMillis() + 6 * 3600_000), chId) }.getOrDefault(guide)
            delay(5 * 60_000)
        }
    }

    // ---- session: live = the engine's time-shift buffer of the channel; archive = the provider's catch-up stream
    var opened by remember { mutableLongStateOf(0L) }
    var retry by remember { mutableIntStateOf(0) }
    LaunchedEffect(chId, from, retry) {
        error = null
        opened = System.currentTimeMillis()
        var session: String? = null
        try {
            val f = from
            if (f != null) {
                val r = Store.catchup(chId, f, System.currentTimeMillis(), wallOf(f, guide.firstOrNull { it.s <= f && f < it.e }))
                val h = (r.obj("headers")?.mapValues { (it.value as? kotlinx.serialization.json.JsonPrimitive)?.content ?: "" } ?: emptyMap()) + listOfNotNull(r.str("ua")?.let { "User-Agent" to it })
                player.setMediaSource(Players.source(ctx, r.str("url")!!, h))
            } else {
                val r = Store.dvr(chId, VIEWER)
                session = r.str("id")
                val h = r.obj("headers")?.mapValues { (it.value as? kotlinx.serialization.json.JsonPrimitive)?.content ?: "" } ?: emptyMap()
                player.setMediaSource(Players.source(ctx, if (r.bool("direct")) r.str("url")!! else Engine.BASE + r.str("url"), h))
            }
            player.prepare(); player.playWhenReady = true
            while (isActive) { delay(20_000); session?.let { Store.keepalive(it) } }
        } catch (e: kotlinx.coroutines.CancellationException) { throw e
        } catch (e: Exception) { error = e.message ?: "The channel didn't start"
        } finally { session?.let { Store.release(it) } }
    }

    // ---- clock: position on the wall clock
    var posMs by remember { mutableLongStateOf(0L) }
    var durMs by remember { mutableLongStateOf(0L) }
    var playing by remember { mutableStateOf(false) }
    var buffering by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        while (true) {
            posMs = player.currentPosition; durMs = player.duration.takeIf { it != C.TIME_UNSET } ?: 0
            playing = player.isPlaying; buffering = player.playbackState == Player.STATE_BUFFERING
            delay(500)
        }
    }
    val now = System.currentTimeMillis()
    val wall = from?.let { it + posMs } ?: (now - (durMs - posMs).coerceAtLeast(0))
    val behind = (now - wall).coerceAtLeast(0)
    val atLive = from == null && behind < 12_000
    val bufStart = from ?: (now - durMs)
    val prog = guide.firstOrNull { it.s <= wall && wall < it.e }
    val span = prog?.let { it.s to it.e } ?: if (archive) (now - 2 * 3600_000) to now else bufStart to now

    fun goLive() { if (from != null) from = null else player.seekToDefaultPosition() }
    fun seekWall(target: Long) {
        val t0 = System.currentTimeMillis()
        val w = minOf(target, t0)
        if (t0 - w < 8000) return goLive()
        val f = from
        val t = if (f != null) w - f else durMs - (t0 - w)
        when {
            t in 0..(durMs - 1000) -> player.seekTo(t)
            f != null && t > durMs && t - durMs < 60_000 -> player.seekTo((durMs - 1000).coerceAtLeast(0)) // still arriving
            archive -> from = w
            else -> player.seekTo(t.coerceIn(0, (durMs - 2000).coerceAtLeast(0)))
        }
    }
    // The archive ends where it was requested: continue from the same moment (or go live).
    DisposableEffect(Unit) {
        val l = object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED && from != null) { val w = from!! + player.currentPosition; from = if (System.currentTimeMillis() - w > 60_000) w else null }
            }
            override fun onPlayerError(e: androidx.media3.common.PlaybackException) { error = e.message ?: "Playback failed" }
        }
        player.addListener(l)
        onDispose { player.removeListener(l) }
    }

    // ---- recording state
    var recs by remember { mutableStateOf<List<J>>(emptyList()) }
    LaunchedEffect(Unit) { while (isActive) { recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(recs); delay(10_000) } }
    val recNow = recs.firstOrNull { it.str("ch") == chId && it.str("status") in setOf("scheduled", "recording") && (it.long("start") ?: 0) <= now && now < (it.long("end") ?: 0) }
    val scope = rememberCoroutineScope()
    val toggleRec = {
        scope.launchSafe {
            if (recNow != null) Store.stopRecording(recNow.str("id")!!)
            else { val p = guide.firstOrNull { it.s <= now && now < it.e }; Store.record(chId, p?.t ?: ch?.str("name") ?: "", p?.s ?: now, p?.e ?: (now + 3600_000)) }
            recs = Store.recordings().map { it as JsonObject }
        }
    }

    // ---- zapping, number entry, controls
    fun zap(d: Int) {
        if (zapList.isEmpty()) return
        val i = zapList.indexOfFirst { it.str("id") == chId }
        tune(zapList[((if (i < 0) 0 else i) + d + zapList.size) % zapList.size].str("id")!!)
    }
    var digits by remember { mutableStateOf("") }
    LaunchedEffect(digits) {
        if (digits.isEmpty()) return@LaunchedEffect
        delay(1500)
        if (digits == "0") last() else org.byNumber(digits.toInt())?.str("id")?.let { tune(it) }
        digits = ""
    }
    var controls by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf<String?>(null) }
    var lastInput by remember { mutableLongStateOf(0L) }
    val bump = { controls = true; lastInput = System.currentTimeMillis() }
    LaunchedEffect(lastInput, playing, menu) { if (playing && menu == null) { delay(4500); controls = false } }
    val root = remember { FocusRequester() }
    val playBtn = remember { FocusRequester() }
    LaunchedEffect(controls, menu) { if (menu == null) runCatching { if (controls && tv) playBtn.requestFocus() else root.requestFocus() } }
    // Focus lost (the app opened straight into the player before its window had focus, or a focused button went away):
    // take it back, or the remote does nothing.
    var hasFocus by remember { mutableStateOf(false) }
    LaunchedEffect(hasFocus, menu) { repeat(25) { if (hasFocus || menu != null) return@LaunchedEffect; delay(200); runCatching { if (controls && tv) playBtn.requestFocus() else root.requestFocus() } } }
    val toggle = { if (player.isPlaying) player.pause() else player.play(); bump() }
    BackHandler {
        when { menu != null -> menu = null; browse != 0 -> { browse = 0; banner = false }; controls && tv -> controls = false; else -> nav.popBackStack() }
    }
    val swipe = remember { SwipeLevel() }

    Box(
        Modifier.fillMaxSize().background(Color.Black).onFocusChanged { hasFocus = it.hasFocus }.focusRequester(root).focusable()
            .onPreviewKeyEvent { e ->
                if (menu != null) return@onPreviewKeyEvent false // the channel list over the video has the keys
                val k = e.nativeKeyEvent.keyCode
                // OK = the channel list over the video (or, while browsing the mini-guide, watch the channel shown). On the release:
                // opened on the press, the list would get the release and "click" its focused row, closing at once.
                if ((k == AKey.KEYCODE_DPAD_CENTER || k == AKey.KEYCODE_ENTER) && !controls) {
                    if (e.type == KeyEventType.KeyUp) { if (browse != 0) shownId?.let { tune(it) } else menu = "channels" }
                    return@onPreviewKeyEvent true
                }
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                if (k in AKey.KEYCODE_0..AKey.KEYCODE_9) { digits = (digits + (k - AKey.KEYCODE_0)).takeLast(4); return@onPreviewKeyEvent true }
                when (k) {
                    AKey.KEYCODE_CHANNEL_UP, AKey.KEYCODE_PAGE_UP -> { zap(-1); true }
                    AKey.KEYCODE_CHANNEL_DOWN, AKey.KEYCODE_PAGE_DOWN -> { zap(1); true }
                    AKey.KEYCODE_MEDIA_PLAY_PAUSE, AKey.KEYCODE_MEDIA_PLAY, AKey.KEYCODE_MEDIA_PAUSE -> { toggle(); true }
                    AKey.KEYCODE_MEDIA_REWIND -> { seekWall(wall - 30_000); bump(); true }
                    AKey.KEYCODE_MEDIA_FAST_FORWARD -> { if (!atLive) seekWall(wall + 30_000); bump(); true }
                    AKey.KEYCODE_MEDIA_RECORD -> { toggleRec(); true }
                    AKey.KEYCODE_GUIDE -> { openGuide(); true }
                    AKey.KEYCODE_INFO -> { banner = !banner; browse = 0; true }
                    AKey.KEYCODE_MENU -> { menu = "guide"; true }
                    AKey.KEYCODE_LAST_CHANNEL -> { last(); true }
                    AKey.KEYCODE_DPAD_UP -> if (!controls) { zap(-1); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_DOWN -> if (!controls) { zap(1); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_LEFT -> when { controls -> { bump(); false }; banner -> { browse--; true }; else -> { seekWall(wall - 10_000); bump(); true } }
                    AKey.KEYCODE_DPAD_RIGHT -> when { controls -> { bump(); false }; banner -> { browse++; true }; else -> { if (!atLive) seekWall(wall + 10_000); bump(); true } }
                    AKey.KEYCODE_DPAD_CENTER, AKey.KEYCODE_ENTER -> { bump(); false } // controls up: the focused button has it
                    AKey.KEYCODE_BACK, AKey.KEYCODE_ESCAPE -> false // Back must not re-show the controls it is about to hide
                    else -> { bump(); false }
                }
            }
            .pointerInput(Unit) {
                detectTapGestures(
                    onTap = { if (menu == null) { controls = !controls; lastInput = System.currentTimeMillis() } },
                    onDoubleTap = { o -> val w = size.width; if (o.x < w / 3) seekWall(wall - 10_000) else if (o.x > w * 2 / 3 && !atLive) seekWall(wall + 10_000) else toggle() },
                )
            }
            .swipeLevels(ctx, swipe, !tv),
    ) {
        VideoSurface(player, Modifier.fillMaxSize(), (st.settings.num("subtitlesSize") ?: 100.0).toFloat() / 100f, raised = controls)
        SwipeLevelBar(swipe)
        if (buffering && error == null) CircularProgressIndicator(Modifier.align(Alignment.Center).size(56.dp), color = K.accent)
        error?.let { msg ->
            Column(Modifier.align(Alignment.Center).clip(RoundedCornerShape(14.dp)).background(K.surface).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(msg, color = K.text)
                KButton("Try again", { error = null; retry++ }, Modifier.padding(top = 12.dp), primary = true)
            }
        }
        if (!playing && !buffering && error == null) Text("❚❚ Paused · ${fmtTime(behind / 1000.0)} behind live", Modifier.align(Alignment.TopCenter).padding(top = 70.dp)
            .osdGlass(RoundedCornerShape(50)).padding(horizontal = 16.dp, vertical = 8.dp), color = K.text)
        if (digits.isNotEmpty()) Column(Modifier.align(Alignment.TopEnd).padding(32.dp).osdGlass(RoundedCornerShape(18.dp), K.accent.copy(alpha = 0.5f)).padding(horizontal = 22.dp, vertical = 12.dp), horizontalAlignment = Alignment.End) {
            Text("CHANNEL", color = Color(0xFFD8D3F3), fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 1.sp)
            Text(digits, color = Color.White, fontSize = 52.sp, fontWeight = FontWeight.Bold)
        }

        AnimatedVisibility(banner && !controls && menu == null && shown != null, Modifier.align(Alignment.BottomStart), enter = fadeIn() + androidx.compose.animation.slideInVertically { it / 6 }, exit = fadeOut()) {
            val sc = shown ?: return@AnimatedVisibility
            MiniGuide(sc, org.numberOf(sc.str("id")!!), if (browse != 0) shownGuide else guide, browse != 0, zapGroup,
                onPrev = { browse-- }, onNext = { browse++ }, onWatch = { tune(sc.str("id")!!) })
        }

        AnimatedVisibility(controls, Modifier.fillMaxSize(), enter = fadeIn(), exit = fadeOut()) {
            Box(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent))).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconBtn(Icons.AutoMirrored.Filled.ArrowBack, "Back", { nav.popBackStack() })
                    ch?.let { Box(Modifier.padding(start = 6.dp)) { LogoTile(it, 60.dp) } }
                    Text("${org.numberOf(chId) ?: ""} ${ch?.str("name") ?: ""}", Modifier.padding(start = 12.dp), color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    prog?.let { Text(" · ${it.t}", color = K.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false)) }
                    Spacer(Modifier.weight(1f))
                    if (recNow != null) Text("● REC", color = K.live, fontWeight = FontWeight.Bold)
                }
                Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color(0x9908080C), Color(0xEB08080C)))).padding(start = 24.dp, end = 24.dp, top = 48.dp, bottom = 14.dp)) {
                    // The bar: the programme being watched (else the last 2 h with catch-up, or the buffer).
                    var scrub by remember { mutableStateOf<Float?>(null) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(hm(span.first), color = Color.White, fontSize = 13.sp)
                        Box(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                            Slider(
                                value = scrub ?: ((wall - span.first) / 1000f), valueRange = 0f..((span.second - span.first) / 1000f).coerceAtLeast(1f),
                                onValueChange = { scrub = minOf(it, (System.currentTimeMillis() - span.first) / 1000f) },
                                onValueChangeFinished = { scrub?.let { seekWall(span.first + (it * 1000).toLong()) }; scrub = null },
                                colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = K.accent2, inactiveTrackColor = Color(0x40FFFFFF)),
                            )
                            scrub?.let { Text(hm(span.first + (it * 1000).toLong()), Modifier.align(Alignment.TopCenter).offset(y = (-18).dp), color = Color.White, fontSize = 12.sp) }
                        }
                        Text(hm(span.second), color = Color.White, fontSize = 13.sp)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        IconBtn(Icons.Filled.KeyboardArrowUp, "Previous channel", { zap(-1); bump() })
                        IconBtn(Icons.Filled.KeyboardArrowDown, "Next channel", { zap(1); bump() })
                        IconBtn(Icons.Filled.FormatListNumbered, "Channel list", { menu = "channels" })
                        if (lastCh != null) IconBtn(Icons.Filled.SwapHoriz, "Last channel", { last(); bump() })
                        IconBtn(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (playing) "Pause" else "Play", toggle, Modifier.focusRequester(playBtn))
                        IconBtn(Icons.Filled.Replay10, "Back 10 seconds", { seekWall(wall - 10_000); bump() })
                        if (!atLive) IconBtn(Icons.Filled.Forward10, "Forward 10 seconds", { seekWall(wall + 10_000); bump() })
                        val li = rememberInteraction()
                        val pill = RoundedCornerShape(50)
                        Row(Modifier.focusRing(li, pill).clip(pill).background(if (atLive) K.live.copy(alpha = 0.22f) else Color.White.copy(alpha = 0.1f))
                            .border(1.dp, if (atLive) K.live.copy(alpha = 0.7f) else Color.White.copy(alpha = 0.25f), pill)
                            .clickable(interactionSource = li, indication = null) { goLive(); bump() }.padding(horizontal = 12.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                            LiveDot(on = atLive)
                            Text("LIVE", color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        }
                        if (!atLive) Text("−${fmtTime(behind / 1000.0)}", color = K.muted, fontSize = 13.sp)
                        Spacer(Modifier.weight(1f))
                        if (archive && prog != null) KButton("Start over", { seekWall(prog.s); bump() }, icon = Icons.Filled.Replay)
                        IconBtn(Icons.AutoMirrored.Filled.List, "Programmes", { menu = "guide" })
                        IconBtn(Icons.Filled.CalendarMonth, "TV guide", { openGuide() })
                        IconBtn(Icons.Filled.FiberManualRecord, if (recNow != null) "Stop recording" else "Record", { toggleRec(); bump() }, on = recNow != null)
                        IconBtn(Icons.Filled.Subtitles, "Subtitles", { menu = "subs" })
                        IconBtn(Icons.Filled.Audiotrack, "Audio", { menu = "audio" })
                        IconBtn(Icons.Filled.AspectRatio, "Picture", { menu = "picture" })
                    }
                }
            }
        }
        if (menu == "channels") ChannelOverlay(org, chId, zapGroup, onClose = { menu = null }) { id, g -> menu = null; tune(id, g) }
    }
    when (menu) {
        "subs" -> PickerDialog("Subtitles", listOf(null to (listOf(TrackChoice("Off", "", false) { disableText(player) }) + trackChoices(player, C.TRACK_TYPE_TEXT)))) { menu = null }
        "audio" -> PickerDialog("Audio", listOf(null to trackChoices(player, C.TRACK_TYPE_AUDIO))) { menu = null }
        "picture" -> PickerDialog("Picture", listOf(null to pictureChoices())) { menu = null }
        "guide" -> ch?.let { c -> ProgrammeDialog(c, onWatch = { f -> menu = null; if (f == null) goLive() else seekWall(f) }) { menu = null } }
    }
}

/** The info card at the bottom-left: the channel's now / next; while browsing, another channel's, until OK switches to it. */
@Composable
private fun MiniGuide(c: J, num: Int?, guide: List<Prog>, browsing: Boolean, group: String, onPrev: () -> Unit, onNext: () -> Unit, onWatch: () -> Unit) {
    val tv = LocalTv.current
    val now = System.currentTimeMillis()
    val cur = guide.firstOrNull { it.s <= now && now < it.e }
    val nxt = guide.firstOrNull { it.s > now }
    val shape = RoundedCornerShape(20.dp)
    Row(
        Modifier.padding(horizontal = if (tv) 32.dp else 12.dp, vertical = if (tv) 28.dp else 16.dp).widthIn(max = 820.dp).fillMaxWidth()
            .osdGlass(shape, if (browsing) Color.White.copy(alpha = 0.6f) else Color.White.copy(alpha = 0.1f)).padding(if (tv) 16.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(if (tv) 18.dp else 12.dp),
    ) {
        if (!tv) IconBtn(Icons.Filled.ChevronLeft, "What's on the previous channel", onPrev)
        LogoTile(c, if (tv) 136.dp else 88.dp, num)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                LiveDot()
                Text("LIVE", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.6.sp)
                Text(groupLabel(group), color = Color(0xFFCFCBE0), fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (cur != null) Text("${hm(cur.s)}–${hm(cur.e)}", color = Color(0xFFCFCBE0), fontSize = 12.sp, maxLines = 1)
            }
            Text(c.str("name") ?: "", color = K.text, fontWeight = FontWeight.Bold, fontSize = if (tv) 24.sp else 19.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (cur != null) {
                Text(cur.t, color = K.text, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Box(Modifier.padding(vertical = 4.dp).fillMaxWidth(0.62f).height(4.dp).clip(RoundedCornerShape(2.dp)).background(Color.White.copy(alpha = 0.12f))) {
                    Box(Modifier.fillMaxWidth(((now - cur.s).toFloat() / (cur.e - cur.s)).coerceIn(0f, 1f)).fillMaxHeight().background(K.accent2))
                }
            } else Text("No guide for this channel", color = K.muted, fontSize = 13.sp)
            if (nxt != null) Text("Next ${hm(nxt.s)} · ${nxt.t}", color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                when { browsing && tv -> "OK: watch this channel · Back: stay"; browsing -> "Tap Watch to switch"; tv -> "◀ ▶ what's on other channels · OK: channel list · 0: last channel"; else -> "‹ › what's on other channels" },
                color = K.muted.copy(alpha = 0.8f), fontSize = 12.sp, maxLines = 1,
            )
        }
        if (browsing) KButton("Watch", onWatch, primary = true)
        if (!tv) IconBtn(Icons.Filled.ChevronRight, "What's on the next channel", onNext)
    }
}

/** Sparkle-style channel list over the playing video: groups | channels with what's on. OK picks, Back closes; the video keeps playing. */
@Composable
private fun ChannelOverlay(org: Organized, chId: String, startGroup: String, onClose: () -> Unit, onPick: (id: String, group: String) -> Unit) {
    val tv = LocalTv.current
    val groups = remember(org) { listOf(ALL) + listOfNotNull(FAV.takeIf { org.lists[FAV]!!.isNotEmpty() }, RECENT.takeIf { org.lists[RECENT]!!.isNotEmpty() }) + org.groups }
    var g by remember { mutableStateOf(startGroup.takeIf { it in groups } ?: ALL) }
    val list = org.lists[g] ?: emptyList()
    var epg by remember { mutableStateOf<J?>(null) }
    LaunchedEffect(g) {
        val ids = list.take(300).mapNotNull { it.str("id") }
        val t = System.currentTimeMillis()
        epg = if (ids.isEmpty()) null else runCatching { Store.epg(ids, t - 60_000, t + 3 * 3600_000) }.getOrNull()
    }
    val at = list.indexOfFirst { it.str("id") == chId }.coerceAtLeast(0)
    val chState = rememberLazyListState((at - 3).coerceAtLeast(0))
    val gState = rememberLazyListState((groups.indexOf(g) - 3).coerceAtLeast(0))
    val target = remember { FocusRequester() }
    var focusList by remember { mutableIntStateOf(0) } // bumped to put the remote on the channel (playing one, else the first)
    LaunchedEffect(g) { chState.scrollToItem((at - 3).coerceAtLeast(0)) }
    LaunchedEffect(focusList) { if (tv) { delay(80); runCatching { target.requestFocus() } } }
    val swallow = Modifier.pointerInput(Unit) { detectTapGestures { } }
    Box(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { onClose() } }) {
        Row(
            swallow.fillMaxHeight().fillMaxWidth(if (tv) 0.62f else 0.9f).widthIn(max = 820.dp)
                .clip(RoundedCornerShape(topEnd = 22.dp, bottomEnd = 22.dp)).background(Color(0xF00E0D14))
                .background(Brush.linearGradient(listOf(K.accent.copy(alpha = 0.16f), Color.Transparent))).padding(vertical = 16.dp),
        ) {
            LazyColumn(Modifier.weight(0.36f).fillMaxHeight(), state = gState, contentPadding = PaddingValues(horizontal = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                items(groups) { x ->
                    val i = rememberInteraction()
                    Row(
                        Modifier.fillMaxWidth().onFocusChanged { if (it.isFocused) g = x }.focusRing(i, RoundedCornerShape(50), 1.02f).clip(RoundedCornerShape(50))
                            .background(if (x == g) Color.White.copy(alpha = 0.1f) else Color.Transparent)
                            .clickable(interactionSource = i, indication = null) { g = x; focusList++ }.padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(groupLabel(x), Modifier.weight(1f), color = if (x == g) K.text else K.muted, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${org.lists[x]?.size ?: 0}", color = K.muted, fontSize = 12.sp)
                    }
                }
            }
            LazyColumn(Modifier.weight(0.64f).fillMaxHeight(), state = chState, contentPadding = PaddingValues(horizontal = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                itemsIndexed(list, key = { _, c -> c.str("id")!! }) { idx, c ->
                    val id = c.str("id")!!
                    val i = rememberInteraction()
                    val now = System.currentTimeMillis()
                    val cur = progs(epg, id).firstOrNull { it.s <= now && now < it.e }
                    Row(
                        Modifier.fillMaxWidth().then(if (idx == at) Modifier.focusRequester(target) else Modifier)
                            .focusRing(i, RoundedCornerShape(14.dp), 1.02f).clip(RoundedCornerShape(14.dp))
                            .background(if (id == chId) Brush.horizontalGradient(listOf(K.accent.copy(alpha = 0.34f), K.accent.copy(alpha = 0.1f))) else Brush.linearGradient(listOf(Color.Transparent, Color.Transparent)))
                            .clickable(interactionSource = i, indication = null) { onPick(id, g) }.padding(horizontal = 10.dp, vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Text(org.numberOf(id)?.toString() ?: "", Modifier.width(30.dp), color = K.muted, fontSize = 13.sp)
                        LogoTile(c, 58.dp, lit = false)
                        Column(Modifier.weight(1f)) {
                            Text(c.str("name") ?: "", color = K.text, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (cur != null) {
                                Text("${hm(cur.s)} ${cur.t}", color = K.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                LinearProgressIndicator({ ((now - cur.s).toFloat() / (cur.e - cur.s)).coerceIn(0f, 1f) }, Modifier.fillMaxWidth().padding(top = 4.dp).height(3.dp), color = K.accent2, trackColor = Color.White.copy(alpha = 0.1f), drawStopIndicator = {})
                            }
                        }
                        if (id == chId) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.semantics { contentDescription = "Playing now" }) {
                            LiveDot(); Text("LIVE", color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
                if (list.isEmpty()) item { Text("No channels here", Modifier.padding(16.dp), color = K.muted) }
            }
        }
    }
}

fun kotlinx.coroutines.CoroutineScope.launchSafe(block: suspend () -> Unit) = launch { runCatching { block() } }
