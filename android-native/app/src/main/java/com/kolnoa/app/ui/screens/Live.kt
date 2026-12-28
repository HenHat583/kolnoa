package com.kolnoa.app.ui.screens

import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.rounded.Dialpad
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.StarBorder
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
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.List
import androidx.compose.material.icons.rounded.*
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

/** A channel's logo on a tile of its own; [name], or its initials, when it has none. */
@Composable
internal fun ChannelLogo(c: J, height: androidx.compose.ui.unit.Dp, modifier: Modifier = Modifier.width(height * 1.45f), name: String? = null) {
    val logo = c.str("logo")?.takeIf { it.isNotBlank() }
    var bad by remember(logo) { mutableStateOf(logo == null) }
    var ink by remember(logo) { mutableStateOf(Ink.Fine) }
    Box(modifier.height(height).clip(RoundedCornerShape(height * 0.18f)).background(if (ink == Ink.Mixed) K.plate else if (bad && name != null) Color.Transparent else K.surface2), contentAlignment = Alignment.Center) {
        if (!bad) LogoImage(logo, null, Modifier.fillMaxSize(0.72f), onInk = { ink = it }) { bad = true }
        else if (name != null) Text(name, Modifier.fillMaxWidth(), color = K.text, fontSize = 11.sp, lineHeight = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        else Text(initials(c), color = K.muted, fontSize = (height.value * 0.32f).sp, fontWeight = FontWeight.SemiBold)
    }
}
private fun initials(c: J) = (c.str("name") ?: "").substringBefore("(").split(' ').filter { it.isNotBlank() }.let { w -> if (w.size > 1) w.take(2).joinToString("") { it.take(1) } else w.firstOrNull()?.take(3) ?: "" }.uppercase()

// ---------------------------------------------------------------- channel browser
// The channel wall: the groups as chips, the TV guide one press away beside the title, every channel a logo tile with its
// programme's progress, its name and what is on under it. OK / tap watches;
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
            TrackChoice("Watch", "Live now", false, Icons.Rounded.PlayArrow) { optionsFor = null; open(c) },
            TrackChoice("Programmes", if ((c.int("archive") ?: 0) > 0) "Today's guide · earlier ones from the archive" else "Today's guide · record what's coming", false, Icons.Rounded.CalendarMonth) { optionsFor = null; guideFor = c },
            TrackChoice("Channel number", num?.let { "Now $it · the number keys jump to it" } ?: "The number keys jump to it", false, Icons.Rounded.Dialpad) { optionsFor = null; numberFor = c },
            TrackChoice(if (id in favs) "Remove from favourites" else "Add to favourites", "", false, if (id in favs) Icons.Rounded.Star else Icons.Rounded.StarBorder) { optionsFor = null; toggleFav(c) },
        ))) { optionsFor = null }
    }
    val now = System.currentTimeMillis()
    val onNow = list.count { c -> progs(epg, c.str("id")!!).any { it.s <= now && now < it.e } }
    val pad = pagePadding()
    val gridState = rememberLazyGridState()
    val place = rememberPlace()
    LazyVerticalGrid(
        GridCells.Adaptive(if (tv) 148.dp else 144.dp), Modifier.fillMaxSize(), gridState, contentPadding = pad,
        horizontalArrangement = Arrangement.spacedBy(if (tv) 16.dp else 14.dp), verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        item(span = { GridItemSpan(maxLineSpan) }) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (!tv) Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    PageTitle("Live TV")
                    Spacer(Modifier.weight(1f))
                    if (tv && onNow > 0) Text("$onNow with a guide right now", color = K.dim, fontSize = 14.sp)
                    KButton("TV guide", { nav.navigate(Routes.guide(group)) }, icon = Icons.Rounded.CalendarMonth)
                }
                Chips { items(groups) { g -> Chip(groupLabel(g), g == group, { group = g }) } }
            }
        }
        items(list, key = { it.str("id")!! }) { c ->
            val id = c.str("id")!!
            ChannelTile(c, org.numberOf(id), progs(epg, id), id in favs, place.tile(id), { open(c) }, { optionsFor = c }) { place.on(id) }
        }
        if (list.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) { Empty("No channels here") }
    }
}

@Composable
private fun rememberSaveableString(initial: String) = androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(initial) }

/** A channel: its logo (number, catch-up, favourite and the programme's progress on it), its name, what's on. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun ChannelTile(c: J, num: Int?, guide: List<Prog>, fav: Boolean, modifier: Modifier, onOpen: () -> Unit, onOptions: () -> Unit, onFocus: () -> Unit) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) onFocus() }
    val now = System.currentTimeMillis()
    val cur = guide.firstOrNull { it.s <= now && now < it.e }
    val shape = RoundedCornerShape(14.dp)
    var held by remember { mutableStateOf(false) } // a long OK opened the options: its release must not also watch
    Column(
        modifier.comesBack(i)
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
        val logo = c.str("logo")?.takeIf { it.isNotBlank() }
        var bad by remember(logo) { mutableStateOf(logo == null) }
        var ink by remember(logo) { mutableStateOf(Ink.Fine) }
        val plate = ink == Ink.Mixed && !bad
        val on = if (plate) K.ink.copy(alpha = 0.72f) else K.soft
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 9f).focusRing(i, shape).clip(shape).background(if (plate) K.plate else if (focused) Color(0xFF2B2E36) else K.surface),
            contentAlignment = Alignment.Center,
        ) {
            if (!bad) LogoImage(logo, null, Modifier.fillMaxWidth(0.56f).fillMaxHeight(0.5f), onInk = { ink = it }) { bad = true }
            else Text(initials(c), color = K.muted, fontSize = 24.sp, fontWeight = FontWeight.SemiBold)
            Text(num?.toString() ?: "", Modifier.align(Alignment.TopStart).padding(start = 11.dp, top = 7.dp), color = on, fontSize = 12.sp, fontWeight = FontWeight.Medium)
            Row(Modifier.align(Alignment.TopEnd).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                if ((c.int("archive") ?: 0) > 0) Icon(Icons.Rounded.History, "Catch-up", tint = on, modifier = Modifier.size(15.dp))
                if (fav) Icon(Icons.Rounded.Star, "Favourite", tint = if (plate) K.ink else K.star, modifier = Modifier.size(16.dp))
            }
            if (cur != null) Progress((now - cur.s).toFloat() / (cur.e - cur.s), Modifier.align(Alignment.BottomCenter).padding(horizontal = 11.dp, vertical = 9.dp).fillMaxWidth(), color = if (plate) K.ink else K.text)
        }
        Text(c.str("name") ?: "", Modifier.padding(top = 10.dp, start = 1.dp), color = K.text, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 18.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(cur?.t ?: (c.str("group") ?: ""), Modifier.padding(start = 1.dp), color = K.dim, fontSize = 12.sp, lineHeight = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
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
    val day = SimpleDateFormat("EEEE d MMM", Locale.getDefault())
    val sections = if (g == null) listOf(null to listOf(TrackChoice("Loading the guide…", "", false) {}))
    else if (g.isEmpty()) listOf(null to listOf(TrackChoice("Watch live", "No guide for this channel", false, Icons.Rounded.PlayArrow) { onWatch(null) }))
    else g.filter { it.e > now || it.s >= archiveFrom }.groupBy { day.format(Date(it.s)) }.map { (d, ps) ->
        d to ps.map { p ->
            val rec = recFor(recs, id, p.s, p.e)
            when {
                p.e <= now -> TrackChoice("${hm(p.s)}  ${p.t}", "Watch from the start", false, Icons.Rounded.History) { onWatch(p.s) }
                p.s <= now -> TrackChoice("${hm(p.s)}  ${p.t}", "On now · watch live", true, Icons.Rounded.PlayArrow) { onWatch(null) }
                else -> TrackChoice("${hm(p.s)}  ${p.t}", if (rec != null) "Will be recorded · pick to cancel" else "Pick to record", false, if (rec != null) Icons.Rounded.FiberManualRecord else Icons.Rounded.Schedule) {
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
            playing = player.isPlaying; buffering = player.playbackState == Player.STATE_BUFFERING || player.playbackState == Player.STATE_IDLE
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
        if (buffering && error == null) Spinner(Modifier.align(Alignment.Center), 52.dp)
        error?.let { msg ->
            Notice("The channel isn't playing", msg, Modifier.align(Alignment.Center)) { KButton("Try again", { error = null; retry++ }, primary = true) }
        }
        if (!playing && !buffering && error == null) Row(
            Modifier.align(Alignment.TopCenter).padding(top = 72.dp).clip(CircleShape).background(K.glass).padding(start = 12.dp, end = 16.dp, top = 7.dp, bottom = 7.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Icon(Icons.Rounded.Pause, null, Modifier.size(18.dp), tint = K.text)
            Text("Paused · ${fmtTime(behind / 1000.0)} behind live", color = K.text, fontSize = 14.sp, fontWeight = FontWeight.Medium)
        }
        if (digits.isNotEmpty()) Text(digits, Modifier.align(Alignment.TopEnd).padding(32.dp).clip(RoundedCornerShape(18.dp)).background(K.glass).padding(horizontal = 22.dp, vertical = 8.dp), color = K.text, fontSize = 44.sp, fontWeight = FontWeight.SemiBold)

        AnimatedVisibility(banner && !controls && menu == null && shown != null, Modifier.align(Alignment.BottomCenter), enter = fadeIn(tween(160)) + slideInVertically(Motion.slow()) { it / 3 }, exit = fadeOut(tween(140))) {
            val sc = shown ?: return@AnimatedVisibility
            MiniGuide(sc, org.numberOf(sc.str("id")!!), if (browse != 0) shownGuide else guide, browse != 0, zapGroup,
                onPrev = { browse-- }, onNext = { browse++ }, onWatch = { tune(sc.str("id")!!) })
        }

        AnimatedVisibility(controls, Modifier.fillMaxSize(), enter = fadeIn(tween(160)), exit = fadeOut(tween(220))) {
            Box(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color(0xB30A0B0E), Color.Transparent))).padding(start = if (tv) 40.dp else 12.dp, end = if (tv) 40.dp else 20.dp, top = if (tv) 26.dp else 14.dp, bottom = 40.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (!tv) IconBtn(Icons.AutoMirrored.Rounded.ArrowBack, "Back", { nav.popBackStack() })
                    if (ch != null) ChannelLogo(ch, 40.dp)
                    Column(Modifier.weight(1f)) {
                        Text("${org.numberOf(chId) ?: ""}  ${ch?.str("name") ?: ""}".trim(), color = K.text, fontSize = 18.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        prog?.let { Text(it.t, color = K.soft, fontSize = 14.sp, lineHeight = 18.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    }
                    if (recNow != null) Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                        Box(Modifier.size(9.dp).background(K.live, CircleShape))
                        Text("Recording", color = K.text, fontSize = 14.sp, fontWeight = FontWeight.Medium)
                    }
                }
                Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xD90A0B0E))))
                    .animateEnterExit(enter = slideInVertically(Motion.slow()) { it / 8 }, exit = ExitTransition.None).padding(start = if (tv) 40.dp else 20.dp, end = if (tv) 40.dp else 20.dp, top = 44.dp, bottom = if (tv) 26.dp else 14.dp)) {
                    // The bar: the programme being watched (else the last 2 h with catch-up, or the buffer).
                    var scrub by remember { mutableStateOf<Float?>(null) }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(hm(span.first), color = K.soft, fontSize = 13.sp)
                        SeekBar(scrub ?: ((wall - span.first) / 1000f), ((span.second - span.first) / 1000f).coerceAtLeast(1f), { scrub = minOf(it, (System.currentTimeMillis() - span.first) / 1000f) },
                            { scrub?.let { seekWall(span.first + (it * 1000).toLong()) }; scrub = null }, Modifier.weight(1f))
                        Text(scrub?.let { hm(span.first + (it * 1000).toLong()) } ?: hm(span.second), color = if (scrub != null) K.text else K.soft, fontSize = 13.sp)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        IconBtn(Icons.Rounded.KeyboardArrowUp, "Previous channel", { zap(-1); bump() })
                        IconBtn(Icons.Rounded.KeyboardArrowDown, "Next channel", { zap(1); bump() })
                        IconBtn(Icons.Rounded.FormatListNumbered, "Channel list", { menu = "channels" })
                        if (lastCh != null) IconBtn(Icons.Rounded.SwapHoriz, "Last channel", { last(); bump() })
                        IconBtn(if (playing) Icons.Rounded.Pause else Icons.Rounded.PlayArrow, if (playing) "Pause" else "Play", toggle, Modifier.focusRequester(playBtn))
                        IconBtn(Icons.Rounded.Replay10, "Back 10 seconds", { seekWall(wall - 10_000); bump() })
                        if (!atLive) IconBtn(Icons.Rounded.Forward10, "Forward 10 seconds", { seekWall(wall + 10_000); bump() })
                        val li = rememberInteraction()
                        val lf by li.collectIsFocusedAsState()
                        Text(if (atLive) "Live" else "Go live", Modifier.padding(horizontal = 6.dp).focusRing(li, CircleShape, 1.06f, ring = false).clip(CircleShape).background(if (lf) K.text else if (atLive) K.liveFill else K.fill2)
                            .clickable(interactionSource = li, indication = null) { goLive(); bump() }.padding(horizontal = 13.dp, vertical = 7.dp), color = if (lf) K.ink else K.text, fontWeight = FontWeight.SemiBold, fontSize = 13.sp, lineHeight = 16.sp)
                        if (!atLive) Text("−${fmtTime(behind / 1000.0)}", color = K.soft, fontSize = 13.sp)
                        Spacer(Modifier.weight(1f))
                        if (archive && prog != null) KButton("Start over", { seekWall(prog.s); bump() }, icon = Icons.Rounded.Replay)
                        IconBtn(Icons.AutoMirrored.Rounded.List, "Programmes", { menu = "guide" })
                        IconBtn(Icons.Rounded.CalendarMonth, "TV guide", { openGuide() })
                        IconBtn(Icons.Rounded.FiberManualRecord, if (recNow != null) "Stop recording" else "Record", { toggleRec(); bump() }, on = recNow != null)
                        IconBtn(Icons.Rounded.Subtitles, "Subtitles", { menu = "subs" })
                        IconBtn(Icons.Rounded.Audiotrack, "Audio", { menu = "audio" })
                        IconBtn(Icons.Rounded.AspectRatio, "Picture", { menu = "picture" })
                    }
                }
            }
        }
        AnimatedVisibility(menu == "channels", Modifier.fillMaxSize(), enter = fadeIn(tween(140)) + slideInHorizontally(Motion.slow()) { -it / 8 }, exit = fadeOut(tween(130)) + slideOutHorizontally(tween(130)) { -it / 16 }) {
            ChannelOverlay(org, chId, zapGroup, onClose = { menu = null }) { id, g -> menu = null; tune(id, g) }
        }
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
    val shape = RoundedCornerShape(24.dp)
    Row(
        Modifier.padding(horizontal = 24.dp, vertical = if (tv) 28.dp else 18.dp).widthIn(max = 840.dp).fillMaxWidth().clip(shape)
            .background(K.glass).border(2.dp, if (browsing) K.text else Color.Transparent, shape).padding(16.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        if (!tv) IconBtn(Icons.Rounded.ChevronLeft, "What's on the previous channel", onPrev)
        ChannelLogo(c, 72.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(num?.toString() ?: "", Modifier.alignByBaseline(), color = K.muted, fontSize = 19.sp, fontWeight = FontWeight.Medium)
                Text(c.str("name") ?: "", Modifier.weight(1f, fill = false).alignByBaseline(), color = K.text, fontWeight = FontWeight.SemiBold, fontSize = 19.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(groupLabel(group), Modifier.alignByBaseline(), color = K.dim, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Text(c.str("name") ?: "", color = K.text, fontWeight = FontWeight.Bold, fontSize = if (tv) 24.sp else 19.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (cur != null) {
                Text("${hm(cur.s)}–${hm(cur.e)}  ${cur.t}", color = K.soft, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Progress((now - cur.s).toFloat() / (cur.e - cur.s), Modifier.padding(vertical = 5.dp).fillMaxWidth(0.7f))
            } else Text("No guide for this channel", color = K.muted, fontSize = 13.sp)
            if (nxt != null) Text("Next ${hm(nxt.s)} · ${nxt.t}", color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                when { browsing && tv -> "OK: watch this channel · Back: stay"; browsing -> "Tap Watch to switch"; tv -> "Left and right: what's on other channels · OK: channel list · 0: last channel"; else -> "Arrows: what's on other channels" },
                color = K.dim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (browsing) KButton("Watch", onWatch, primary = true)
        if (!tv) IconBtn(Icons.Rounded.ChevronRight, "What's on the next channel", onNext)
    }
}

/** The channel list over the playing video: groups | channels with what's on. OK picks, Back closes; the video keeps playing. */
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
            swallow.fillMaxHeight().fillMaxWidth(if (tv) 0.72f else 0.94f).widthIn(max = 860.dp)
                .background(Brush.horizontalGradient(0f to K.bg.copy(alpha = 0.97f), 0.8f to K.bg.copy(alpha = 0.92f), 1f to Color.Transparent)).padding(start = if (tv) 20.dp else 8.dp, end = 50.dp),
        ) {
            val ends = PaddingValues(horizontal = 8.dp, vertical = 24.dp)
            LazyColumn(Modifier.weight(0.36f).fillMaxHeight(), state = gState, contentPadding = ends, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                items(groups) { x ->
                    Line({ g = x; focusList++ }, Modifier.onFocusChanged { if (it.isFocused) g = x }, on = x == g) { fg, dim ->
                        Text(groupLabel(x), Modifier.weight(1f), color = if (x == g) fg else dim, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text("${org.lists[x]?.size ?: 0}", color = dim, fontSize = 12.sp)
                    }
                }
            }
            LazyColumn(Modifier.weight(0.64f).fillMaxHeight(), state = chState, contentPadding = ends, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                itemsIndexed(list, key = { _, c -> c.str("id")!! }) { idx, c ->
                    val id = c.str("id")!!
                    val now = System.currentTimeMillis()
                    val cur = progs(epg, id).firstOrNull { it.s <= now && now < it.e }
                    Line({ onPick(id, g) }, if (idx == at) Modifier.focusRequester(target) else Modifier, on = id == chId, pad = PaddingValues(10.dp, 8.dp)) { fg, dim ->
                        Text(org.numberOf(id)?.toString() ?: "", Modifier.width(30.dp), color = dim, fontSize = 13.sp, textAlign = TextAlign.End, maxLines = 1)
                        ChannelLogo(c, 38.dp)
                        Column(Modifier.weight(1f)) {
                            Text(c.str("name") ?: "", color = fg, fontSize = 15.sp, lineHeight = 19.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (cur != null) Text(cur.t, color = dim, fontSize = 12.sp, lineHeight = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                        if (cur != null) Box(Modifier.width(44.dp).height(3.dp).clip(CircleShape).background(dim.copy(alpha = 0.3f))) { Box(Modifier.fillMaxHeight().fillMaxWidth(((now - cur.s).toFloat() / (cur.e - cur.s)).coerceIn(0f, 1f)).background(fg)) }
                        if (id == chId) Icon(Icons.Rounded.PlayArrow, "Playing now", tint = fg, modifier = Modifier.size(20.dp))
                    }
                }
                if (list.isEmpty()) item { Text("No channels here", Modifier.padding(16.dp), color = K.muted) }
            }
        }
    }
}

fun kotlinx.coroutines.CoroutineScope.launchSafe(block: suspend () -> Unit) = launch { runCatching { block() } }
