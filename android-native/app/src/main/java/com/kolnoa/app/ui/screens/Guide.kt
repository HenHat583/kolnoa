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
    LaunchedEffect(g, bucket) {
        val ids = rows.mapNotNull { it.str("id") }
        val from = bucket * BLOCK - 3 * 3600_000L
        val o = runCatching { Store.epg(ids, from, from + BLOCK + 6 * 3600_000L) }.getOrNull()
        if (o != null) epg = ids.associateWith { progs(o, it) }
    }
    var recs by remember { mutableStateOf<List<J>>(emptyList()) }
    LaunchedEffect(Unit) { recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(emptyList()) }

    var focused by remember { mutableStateOf<Pair<J, Prog?>?>(null) }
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
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            IconBtn(Icons.AutoMirrored.Filled.ArrowBack, "Back", { nav.popBackStack() })
            Text("TV guide", color = K.text, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Text(SimpleDateFormat("EEEE d MMM", Locale.getDefault()).format(Date(ws)), color = K.muted, modifier = Modifier.weight(1f), maxLines = 1)
            IconBtn(Icons.Filled.ChevronLeft, "Earlier", { page(-2) })
            IconBtn(Icons.Filled.Schedule, "Now", { ws = nowSlot })
            IconBtn(Icons.Filled.ChevronRight, "Later", { page(2) })
        }
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(vertical = 8.dp)) {
            items(groups) { x -> Chip(groupLabel(x), x == g, { g = x }) }
        }
        Details(focused, Modifier.fillMaxWidth().height(if (tv) 92.dp else 64.dp))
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
                                if (list.isEmpty()) {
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
            if (n in ws until we) Box(Modifier.padding(start = chW).offset(x = x(n)).width(2.dp).fillMaxHeight().background(K.live))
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
            .background(if (on) K.text else if (now) K.accent.copy(alpha = 0.28f) else K.surface.copy(alpha = if (past) 0.55f else 1f))
            .clickable(interactionSource = i, indication = null, onClick = onClick).padding(horizontal = 8.dp, vertical = 4.dp),
        contentAlignment = Alignment.CenterStart,
    ) { content(on) }
}

/** What's under the remote: channel, title, time, description. */
@Composable
private fun Details(sel: Pair<J, Prog?>?, modifier: Modifier) {
    Column(modifier.padding(bottom = 6.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        val (c, p) = sel ?: return@Column
        val now = System.currentTimeMillis()
        val day = SimpleDateFormat("EEE", Locale.getDefault())
        Text(listOfNotNull(c.str("name"), p?.let { "${day.format(Date(it.s))} ${hm(it.s)}–${hm(it.e)}" }, p?.takeIf { it.s <= now && now < it.e }?.let { "On now" }).joinToString("  ·  "), color = K.muted, fontSize = 13.sp, maxLines = 1)
        Text(p?.t ?: "Watch live", color = K.text, fontSize = 18.sp, fontWeight = FontWeight.Bold, maxLines = 1, overflow = TextOverflow.Ellipsis)
        p?.d?.takeIf { it.isNotBlank() }?.let { Text(it, color = K.muted, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) }
    }
}
