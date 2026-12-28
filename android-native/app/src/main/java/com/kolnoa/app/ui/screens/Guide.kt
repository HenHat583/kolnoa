package com.kolnoa.app.ui.screens

import android.view.KeyEvent as AKey
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.text.SimpleDateFormat
import java.util.*

private const val SLOT = 30 * 60_000L
private const val BLOCK = 6 * 3600_000L
private const val MAX_ROWS = 300

/**
 * The TV guide: channels × time. The window pages by half hours as the remote walks off its edge (or with the arrows);
 * the programme under the remote is described at the top. Now = watch, past = catch-up, future = record / cancel.
 */
@Composable
fun GuideScreen(nav: NavHostController, startGroup: String) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var all by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(Unit) { all = runCatching { ChannelCache.get() }.getOrDefault(emptyList()) }
    val chans = all ?: return Loading("Loading the TV guide…")
    val org = remember(chans, st.tv, st.profile) { organize(chans, st.tv, st.profile?.bool("kids") == true) }
    val groups = remember(org) { listOf(ALL) + listOfNotNull(FAV.takeIf { org.lists[FAV]!!.isNotEmpty() }, RECENT.takeIf { org.lists[RECENT]!!.isNotEmpty() }) + org.groups }
    var g by rememberSaveable { mutableStateOf(startGroup.takeIf { it in groups } ?: ALL) }
    val rows = (org.lists[g] ?: emptyList()).take(MAX_ROWS)

    val spanMin = if (tv) 150 else 90
    val nowSlot = remember { System.currentTimeMillis() / SLOT * SLOT }
    var ws by rememberSaveable { mutableLongStateOf(nowSlot) } // window start
    val we = ws + spanMin * 60_000L
    val minWs = nowSlot - 24 * 3600_000L
    val maxWs = nowSlot + 48 * 3600_000L
    fun page(d: Int) { ws = (ws + d * SLOT).coerceIn(minWs, maxWs) }

    // Guide data for this group, a 6-hour block (+ margins) at a time.
    var epg by remember { mutableStateOf<Map<String, List<Prog>>>(emptyMap()) }
    val bucket = ws / BLOCK
    var reading by remember(g, bucket) { mutableStateOf(true) }
    LaunchedEffect(g, bucket) {
        val ids = rows.mapNotNull { it.str("id") }
        val from = bucket * BLOCK - 3 * 3600_000L
        val o = runCatching { Store.epg(ids, from, from + BLOCK + 6 * 3600_000L) }.getOrNull()
        if (o != null) epg = ids.associateWith { progs(o, it) }
        reading = false
    }
    var recs by remember { mutableStateOf<List<J>>(emptyList()) }
    LaunchedEffect(Unit) { recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(emptyList()) }

    var focused by remember(g) { mutableStateOf<Pair<J, Prog?>?>(null) }
    val first = remember { FocusRequester() }
    var focusedOnce by remember { mutableStateOf(false) }
    LaunchedEffect(epg.isNotEmpty()) { if (tv && epg.isNotEmpty() && !focusedOnce) { delay(100); focusedOnce = runCatching { first.requestFocus() }.isSuccess } }

    fun watch(id: String, from: Long?) = nav.navigate(Routes.watch(id, g, from)) {
        // Opened from the player: replace it rather than stack a second one.
        nav.previousBackStackEntry?.destination?.route?.takeIf { it.startsWith("watch") }?.let { popUpTo(it) { inclusive = true } }
    }
    fun act(c: J, p: Prog?) {
        val id = c.str("id")!!
        val now = System.currentTimeMillis()
        val archive = (c.int("archive") ?: 0).coerceAtMost(7) * 86_400_000L
        when {
            p == null || (p.s <= now && now < p.e) -> watch(id, null)
            p.e <= now -> if (now - p.s < archive) watch(id, p.s)
                else android.widget.Toast.makeText(ctx, "This channel has no catch-up for “${p.t}”", android.widget.Toast.LENGTH_SHORT).show()
            else -> scope.launch {
                toggleRecording(ctx, id, p, recFor(recs, id, p.s, p.e))
                recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(recs)
            }
        }
    }

    val chW = if (tv) 230.dp else 112.dp
    val rowH = if (tv) 62.dp else 56.dp
    Column(Modifier.fillMaxSize().background(K.bg).padding(if (tv) PaddingValues(horizontal = 32.dp, vertical = 20.dp) else PaddingValues(horizontal = 8.dp, vertical = 8.dp))) {
        Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
        // Jumps (BobTV-like): now, tonight at nine, tomorrow at nine; the arrows page by an hour.
        fun at9(days: Int) = Calendar.getInstance().apply { add(Calendar.DAY_OF_YEAR, days); set(Calendar.HOUR_OF_DAY, 21); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis
        fun jump(t: Long) { ws = ((t - SLOT) / SLOT * SLOT).coerceIn(minWs, maxWs) }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            IconBtn(Icons.AutoMirrored.Filled.ArrowBack, "Back", { nav.popBackStack() })
            Text("TV guide", color = K.text, fontSize = if (tv) 26.sp else 22.sp, fontWeight = FontWeight.Bold)
            if (tv) Text(SimpleDateFormat("EEEE d MMM", Locale.getDefault()).format(Date(ws)), color = K.muted, maxLines = 1)
            Spacer(Modifier.weight(1f))
            IconBtn(Icons.Filled.ChevronLeft, "Earlier", { page(-2) })
            IconBtn(Icons.Filled.ChevronRight, "Later", { page(2) })
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(vertical = 6.dp)) {
            item { Chip("Now", ws == nowSlot, { ws = nowSlot }) }
            item { Chip("Tonight 21:00", false, { jump(at9(0)) }) }
            item { Chip("Tomorrow 21:00", false, { jump(at9(1)) }) }
            item { Spacer(Modifier.width(10.dp)) }
            items(groups) { x -> Chip(groupLabel(x), x == g, { g = x }) }
        }
        val target = if (ws == nowSlot) System.currentTimeMillis() else ws + SLOT
        Details(focused?.takeIf { (_, p) -> p == null || (p.e > ws && p.s < we) } ?: rows.firstNotNullOfOrNull { c -> epg[c.str("id")!!]?.firstOrNull { it.s <= target && target < it.e }?.let { c to it } },
            Modifier.fillMaxWidth().height(if (tv) 112.dp else 84.dp))
        if (reading && rows.isNotEmpty()) Text("Reading the TV guide…", color = K.muted, fontSize = 13.sp)
        if (!reading && rows.isNotEmpty() && rows.none { epg[it.str("id")!!].orEmpty().isNotEmpty() })
            Text("No guide for these channels yet. Kolnoa reads it from your playlist, or from a public guide for its country; you can also set a guide (XMLTV) link for the playlist in Settings.",
                Modifier.fillMaxWidth().padding(bottom = 8.dp).clip(RoundedCornerShape(12.dp)).background(Color(0x22FBBF24)).padding(12.dp), color = Color(0xFFF3E6C4), fontSize = 13.sp)
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val trackW = maxWidth - chW
            val perMs = trackW / (spanMin * 60_000f)
            val x = { t: Long -> perMs * (t.coerceIn(ws, we) - ws).toFloat() }
            Column {
                // time ruler
                Box(Modifier.padding(start = chW).width(trackW).height(24.dp)) {
                    var t = ws
                    while (t < we) { Text(hm(t), Modifier.offset(x = x(t)).padding(start = 4.dp), color = K.muted, fontSize = 12.sp); t += SLOT }
                }
                LazyColumn(Modifier.fillMaxSize()) {
                    itemsIndexed(rows, key = { _, c -> c.str("id")!! }) { idx, c ->
                        val id = c.str("id")!!
                        val list = epg[id].orEmpty().filter { it.e > ws && it.s < we }
                        Row(Modifier.height(rowH).fillMaxWidth().padding(vertical = 2.dp)) {
                            GuideCell(Modifier.width(chW).fillMaxHeight(), onFocus = { focused = c to null }, onClick = { watch(id, null) }) { on ->
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Text(org.numberOf(id)?.toString() ?: "", color = if (on) K.bg else K.muted, fontSize = 13.sp)
                                    ChannelLogo(c, 36.dp)
                                    if (tv || chW > 100.dp) Text(c.str("name") ?: "", color = if (on) K.bg else K.text, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                }
                            }
                            Box(Modifier.width(trackW).fillMaxHeight()) {
                                if (list.isEmpty() && !reading) {
                                    GuideCell(Modifier.padding(start = 2.dp).fillMaxSize().then(if (idx == 0) Modifier.focusRequester(first) else Modifier),
                                        onFocus = { focused = c to null }, onClick = { watch(id, null) }) { on -> Text("No guide · watch live", color = if (on) K.bg else K.muted, fontSize = 13.sp, maxLines = 1) }
                                }
                                val now = System.currentTimeMillis()
                                val start = if (idx == 0) list.indexOfFirst { it.s <= now && now < it.e }.coerceAtLeast(0) else -1 // where the remote starts
                                list.forEachIndexed { i, p ->
                                    key(p.s) {
                                        val rec = p.s > now && recFor(recs, id, p.s, p.e) != null
                                        GuideCell(
                                            Modifier.offset(x = x(p.s) + 2.dp).width((x(p.e) - x(p.s) - 2.dp).coerceAtLeast(2.dp)).fillMaxHeight()
                                                .then(if (i == start) Modifier.focusRequester(first) else Modifier)
                                                // Walking off the window's edge moves the window (the remote stays on this programme).
                                                .onPreviewKeyEvent { e ->
                                                    if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                                                    when (e.nativeKeyEvent.keyCode) {
                                                        AKey.KEYCODE_DPAD_RIGHT -> if (p.e >= we && ws < maxWs) { page(1); true } else false
                                                        AKey.KEYCODE_DPAD_LEFT -> if (p.s <= ws && ws > minWs) { page(-1); true } else false
                                                        else -> false
                                                    }
                                                },
                                            now = p.s <= now && now < p.e, past = p.e <= now,
                                            onFocus = { focused = c to p }, onClick = { act(c, p) },
                                        ) { on ->
                                            Column {
                                                Text((if (rec) "● " else "") + p.t, color = if (on) K.bg else if (rec) K.live else K.text, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                                Text(hm(p.s), color = if (on) K.bg.copy(alpha = 0.7f) else K.muted, fontSize = 11.sp, maxLines = 1)
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    if ((org.lists[g]?.size ?: 0) > MAX_ROWS) item { Text("Showing the first $MAX_ROWS channels: pick a group to narrow it.", Modifier.padding(12.dp), color = K.muted, fontSize = 13.sp) }
                    if (rows.isEmpty()) item { Empty("No channels here") }
                }
            }
            // now line
            val n = System.currentTimeMillis()
            if (n in ws until we) {
                Box(Modifier.padding(start = chW).offset(x = x(n)).width(2.dp).fillMaxHeight().background(K.live))
                Text(hm(n), Modifier.padding(start = chW).offset(x = x(n) - 22.dp).clip(RoundedCornerShape(50)).background(K.live).padding(horizontal = 6.dp, vertical = 2.dp), color = Color.White, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
        }
    }
}

@Composable
private fun GuideCell(modifier: Modifier, now: Boolean = false, past: Boolean = false, onFocus: () -> Unit, onClick: () -> Unit, content: @Composable (focused: Boolean) -> Unit) {
    val i = rememberInteraction()
    val on by i.collectIsFocusedAsState()
    val shape = RoundedCornerShape(8.dp)
    Box(
        modifier.onFocusChanged { if (it.isFocused) onFocus() }.clip(shape)
            .background(if (on) Brush.linearGradient(listOf(K.text, K.text)) else if (now) Brush.horizontalGradient(listOf(K.accent.copy(alpha = 0.5f), K.accent.copy(alpha = 0.22f)))
                else Brush.linearGradient(listOf(K.surface2.copy(alpha = if (past) 0.5f else 1f), K.surface2.copy(alpha = if (past) 0.5f else 1f))))
            .clickable(interactionSource = i, indication = null, onClick = onClick).padding(horizontal = 8.dp, vertical = 4.dp),
        contentAlignment = Alignment.CenterStart,
    ) { content(on) }
}

/** What's under the remote: channel, title, time, description. */
@Composable
private fun Details(sel: Pair<J, Prog?>?, modifier: Modifier) {
    val tv = LocalTv.current
    Row(
        modifier.padding(bottom = 8.dp).clip(RoundedCornerShape(16.dp))
            .background(Brush.horizontalGradient(listOf(K.accent.copy(alpha = 0.26f), K.accent.copy(alpha = 0.05f), K.surface)))
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        val (c, p) = sel ?: return@Row
        val now = System.currentTimeMillis()
        val day = SimpleDateFormat("EEE", Locale.getDefault())
        ChannelLogo(c, if (tv) 72.dp else 52.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(listOfNotNull(c.str("name"), p?.let { "${day.format(Date(it.s))} ${hm(it.s)}–${hm(it.e)}" }).joinToString("  ·  "), color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                if (p != null && p.s <= now && now < p.e) Text("ON NOW", Modifier.clip(RoundedCornerShape(4.dp)).background(K.live).padding(horizontal = 6.dp, vertical = 1.dp), color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
            }
            Text(p?.t ?: "Watch live", color = K.text, fontSize = if (tv) 22.sp else 18.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
            p?.d?.takeIf { it.isNotBlank() }?.let { Text(it, color = K.text.copy(alpha = 0.7f), fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) }
        }
    }
}
