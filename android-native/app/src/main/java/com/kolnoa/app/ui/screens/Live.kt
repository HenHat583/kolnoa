package com.kolnoa.app.ui.screens

import android.view.KeyEvent as AKey
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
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

data class Prog(val s: Long, val e: Long, val t: String, val w: String?)
private fun progs(o: J?, id: String) = o?.objs(id)?.map { Prog(it.long("s") ?: 0, it.long("e") ?: 0, it.str("t") ?: "", it.str("w")) } ?: emptyList()

// Xtream timeshift URLs want the provider's wall clock ("YYYY-MM-DD:HH-MM"): shift the guide's own wall time when known.
private fun wallOf(ms: Long, ref: Prog?): String {
    val utc = TimeZone.getTimeZone("UTC")
    val f = SimpleDateFormat("yyyy-MM-dd:HH-mm", Locale.US).apply { timeZone = utc }
    val base = ref?.w?.let { w -> runCatching { f.parse(w)!!.time + (ms - ref.s) }.getOrNull() } ?: (ms + TimeZone.getDefault().getOffset(ms))
    return f.format(Date(base))
}

@Composable
private fun ChannelLogo(c: J, size: androidx.compose.ui.unit.Dp) {
    var bad by remember(c.str("logo")) { mutableStateOf(false) }
    Box(Modifier.size(size).clip(RoundedCornerShape(8.dp)).background(K.surface2), contentAlignment = Alignment.Center) {
        val logo = c.str("logo")
        if (!logo.isNullOrBlank() && !bad) AsyncImage(logo, null, Modifier.fillMaxSize().padding(3.dp), contentScale = ContentScale.Fit, onError = { bad = true })
        else Text((c.str("name") ?: "").take(2), color = K.muted, fontSize = 13.sp)
    }
}

// ---------------------------------------------------------------- channel browser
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
    guideFor?.let { c ->
        ProgrammeDialog(c, onWatch = { from -> guideFor = null; nav.navigate(Routes.watch(c.str("id")!!, group, from)) }) { guideFor = null }
    }
    val channelList: @Composable (Modifier) -> Unit = { m ->
        val state = rememberLazyListState()
        LaunchedEffect(group) { state.scrollToItem(0) }
        LazyColumn(m, state = state, verticalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(vertical = 8.dp)) {
            items(list, key = { it.str("id")!! }) { c -> ChannelRow(c, org.numberOf(c.str("id")!!), progs(epg, c.str("id")!!), c.str("id") in favs, { open(c) }, { toggleFav(c) }, { guideFor = c }) }
            if (list.isEmpty()) item { Empty("No channels here") }
        }
    }
    if (tv) {
        Row(Modifier.fillMaxSize().padding(start = 24.dp, top = 24.dp, end = 24.dp)) {
            LazyColumn(Modifier.width(280.dp).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                item { SectionTitle("Live TV") }
                items(groups) { g ->
                    val i = rememberInteraction()
                    Text(
                        groupLabel(g), Modifier.fillMaxWidth().focusRing(i, RoundedCornerShape(10.dp), 1.03f).clip(RoundedCornerShape(10.dp))
                            .background(if (g == group) K.surface2 else Color.Transparent)
                            .clickable(interactionSource = i, indication = null) { group = g }.padding(horizontal = 14.dp, vertical = 11.dp),
                        color = if (g == group) K.text else K.muted, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Spacer(Modifier.width(20.dp))
            channelList(Modifier.weight(1f).fillMaxHeight())
        }
    } else {
        Column(Modifier.fillMaxSize().padding(horizontal = 12.dp)) {
            Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp), contentPadding = PaddingValues(vertical = 10.dp)) {
                items(groups) { g -> Chip(groupLabel(g), g == group, { group = g }) }
            }
            channelList(Modifier.weight(1f))
        }
    }
}

@Composable
private fun rememberSaveableString(initial: String) = androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(initial) }

@Composable
private fun ChannelRow(c: J, num: Int?, guide: List<Prog>, fav: Boolean, onOpen: () -> Unit, onFav: () -> Unit, onGuide: () -> Unit) {
    val i = rememberInteraction()
    val now = System.currentTimeMillis()
    val cur = guide.firstOrNull { it.s <= now && now < it.e }
    // The channel itself and its buttons are siblings, so the remote's Right moves from the channel to Guide and Favourite.
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(K.surface).padding(end = 8.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            Modifier.weight(1f).focusRing(i, RoundedCornerShape(12.dp), 1.02f).clip(RoundedCornerShape(12.dp))
                .clickable(interactionSource = i, indication = null, onClick = onOpen).padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(num?.toString() ?: "", Modifier.width(40.dp), color = K.muted, fontSize = 14.sp)
            ChannelLogo(c, 48.dp)
            Column(Modifier.weight(1f)) {
                Text(c.str("name") ?: "", color = K.text, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (cur != null) {
                    Text("${hm(cur.s)} ${cur.t}", color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    LinearProgressIndicator({ ((now - cur.s).toFloat() / (cur.e - cur.s)).coerceIn(0f, 1f) }, Modifier.fillMaxWidth().padding(top = 4.dp).height(3.dp), color = K.accent, trackColor = K.surface2, drawStopIndicator = {})
                }
            }
            if ((c.int("archive") ?: 0) > 0) Icon(Icons.Filled.History, "Catch-up", tint = K.muted, modifier = Modifier.size(18.dp))
        }
        IconBtn(Icons.AutoMirrored.Filled.List, "Guide", onGuide, size = 38.dp)
        IconBtn(if (fav) Icons.Filled.Star else Icons.Filled.StarBorder, "Favourite", onFav, size = 38.dp)
    }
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
            val rec = recs.firstOrNull { it.str("ch") == id && it.str("status") in setOf("scheduled", "recording") && (it.long("start") ?: 0) < p.e && p.s < (it.long("end") ?: 0) }
            when {
                p.e <= now -> TrackChoice("⏪  ${hm(p.s)}  ${p.t}", "Watch from the start", false) { onWatch(p.s) }
                p.s <= now -> TrackChoice("▶  ${hm(p.s)}  ${p.t}", "On now · watch live", true) { onWatch(null) }
                else -> TrackChoice("${hm(p.s)}  ${p.t}", if (rec != null) "● Recording set · pick to cancel" else "Pick to record", false) {
                    scope.launch {
                        val msg = runCatching {
                            if (rec != null) { Store.stopRecording(rec.str("id")!!); "Recording cancelled" }
                            else { Store.record(id, p.t, p.s, p.e); "Will record “${p.t}” at ${hm(p.s)}" }
                        }.getOrElse { it.message ?: "Couldn't set the recording" }
                        android.widget.Toast.makeText(ctx, msg, android.widget.Toast.LENGTH_LONG).show()
                    }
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
    val zapList = org.lists[group]?.takeIf { it.isNotEmpty() } ?: org.lists[ALL] ?: emptyList()
    var chId by remember { mutableStateOf(startCh) }
    val ch = all.firstOrNull { it.str("id") == chId }
    val archive = (ch?.int("archive") ?: 0) > 0
    var from by remember(chId) { mutableStateOf(if (chId == startCh) startFrom else null) } // wall-clock ms when playing from the archive
    var error by remember { mutableStateOf<String?>(null) }
    var banner by remember { mutableStateOf(true) }
    LaunchedEffect(chId) { banner = true; delay(5000); banner = false }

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
        chId = zapList[((if (i < 0) 0 else i) + d + zapList.size) % zapList.size].str("id")!!
    }
    var digits by remember { mutableStateOf("") }
    LaunchedEffect(digits) {
        if (digits.isEmpty()) return@LaunchedEffect
        delay(1500)
        org.byNumber(digits.toInt())?.str("id")?.let { chId = it }
        digits = ""
    }
    var controls by remember { mutableStateOf(false) }
    var menu by remember { mutableStateOf<String?>(null) }
    var lastInput by remember { mutableLongStateOf(0L) }
    val bump = { controls = true; lastInput = System.currentTimeMillis() }
    LaunchedEffect(lastInput, playing, menu) { if (playing && menu == null) { delay(4500); controls = false } }
    val root = remember { FocusRequester() }
    val playBtn = remember { FocusRequester() }
    LaunchedEffect(controls) { runCatching { if (controls && tv) playBtn.requestFocus() else root.requestFocus() } }
    val toggle = { if (player.isPlaying) player.pause() else player.play(); bump() }
    BackHandler {
        when { menu != null -> menu = null; controls && tv -> controls = false; else -> nav.popBackStack() }
    }
    val swipe = remember { SwipeLevel() }

    Box(
        Modifier.fillMaxSize().background(Color.Black).focusRequester(root).focusable()
            .onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                val k = e.nativeKeyEvent.keyCode
                if (k in AKey.KEYCODE_0..AKey.KEYCODE_9) { digits = (digits + (k - AKey.KEYCODE_0)).takeLast(4); return@onPreviewKeyEvent true }
                when (k) {
                    AKey.KEYCODE_CHANNEL_UP, AKey.KEYCODE_PAGE_UP -> { zap(-1); true }
                    AKey.KEYCODE_CHANNEL_DOWN, AKey.KEYCODE_PAGE_DOWN -> { zap(1); true }
                    AKey.KEYCODE_MEDIA_PLAY_PAUSE, AKey.KEYCODE_MEDIA_PLAY, AKey.KEYCODE_MEDIA_PAUSE -> { toggle(); true }
                    AKey.KEYCODE_MEDIA_REWIND -> { seekWall(wall - 30_000); bump(); true }
                    AKey.KEYCODE_MEDIA_FAST_FORWARD -> { if (!atLive) seekWall(wall + 30_000); bump(); true }
                    AKey.KEYCODE_MEDIA_RECORD -> { toggleRec(); true }
                    AKey.KEYCODE_GUIDE, AKey.KEYCODE_INFO, AKey.KEYCODE_MENU -> { menu = "guide"; true }
                    AKey.KEYCODE_DPAD_UP -> if (!controls) { zap(-1); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_DOWN -> if (!controls) { zap(1); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_LEFT -> if (!controls) { seekWall(wall - 10_000); bump(); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_RIGHT -> if (!controls) { if (!atLive) seekWall(wall + 10_000); bump(); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_CENTER, AKey.KEYCODE_ENTER -> if (!controls) { bump(); true } else { bump(); false }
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
            .clip(RoundedCornerShape(50)).background(K.surface.copy(alpha = 0.9f)).padding(horizontal = 14.dp, vertical = 6.dp), color = K.text)
        if (digits.isNotEmpty()) Text(digits, Modifier.align(Alignment.TopEnd).padding(32.dp), color = Color.White, fontSize = 48.sp, fontWeight = FontWeight.Bold)

        AnimatedVisibility(banner && !controls && ch != null, Modifier.align(Alignment.TopStart), enter = fadeIn(), exit = fadeOut()) {
            Row(Modifier.padding(24.dp).clip(RoundedCornerShape(14.dp)).background(K.surface.copy(alpha = 0.92f)).padding(14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                ChannelLogo(ch!!, 64.dp)
                Column {
                    Text("${org.numberOf(chId) ?: ""}  ${ch.str("name")}", color = K.text, fontWeight = FontWeight.Bold, fontSize = 18.sp)
                    val cur = guide.firstOrNull { it.s <= now && now < it.e }
                    val nxt = guide.firstOrNull { it.s > now }
                    if (cur != null) Text("${hm(cur.s)}–${hm(cur.e)}  ${cur.t}", color = K.text)
                    if (nxt != null) Text("Next ${hm(nxt.s)} · ${nxt.t}", color = K.muted, fontSize = 13.sp)
                }
            }
        }

        AnimatedVisibility(controls, Modifier.fillMaxSize(), enter = fadeIn(), exit = fadeOut()) {
            Box(Modifier.fillMaxSize()) {
                Row(Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent))).padding(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconBtn(Icons.AutoMirrored.Filled.ArrowBack, "Back", { nav.popBackStack() })
                    Text("${org.numberOf(chId) ?: ""} ${ch?.str("name") ?: ""}", Modifier.padding(start = 8.dp), color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.SemiBold)
                    prog?.let { Text(" · ${it.t}", color = K.muted, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false)) }
                    Spacer(Modifier.weight(1f))
                    if (recNow != null) Text("● REC", color = K.live, fontWeight = FontWeight.Bold)
                }
                Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xDD000000)))).padding(horizontal = 20.dp, vertical = 12.dp)) {
                    // The bar: the programme being watched (else the last 2 h with catch-up, or the buffer).
                    var scrub by remember { mutableStateOf<Float?>(null) }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(hm(span.first), color = Color.White, fontSize = 13.sp)
                        Box(Modifier.weight(1f).padding(horizontal = 12.dp)) {
                            Slider(
                                value = scrub ?: ((wall - span.first) / 1000f), valueRange = 0f..((span.second - span.first) / 1000f).coerceAtLeast(1f),
                                onValueChange = { scrub = minOf(it, (System.currentTimeMillis() - span.first) / 1000f) },
                                onValueChangeFinished = { scrub?.let { seekWall(span.first + (it * 1000).toLong()) }; scrub = null },
                                colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = K.accent, inactiveTrackColor = Color(0x55FFFFFF)),
                            )
                            scrub?.let { Text(hm(span.first + (it * 1000).toLong()), Modifier.align(Alignment.TopCenter).offset(y = (-18).dp), color = Color.White, fontSize = 12.sp) }
                        }
                        Text(hm(span.second), color = Color.White, fontSize = 13.sp)
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        IconBtn(Icons.Filled.KeyboardArrowUp, "Previous channel", { zap(-1); bump() })
                        IconBtn(Icons.Filled.KeyboardArrowDown, "Next channel", { zap(1); bump() })
                        IconBtn(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (playing) "Pause" else "Play", toggle, Modifier.focusRequester(playBtn))
                        IconBtn(Icons.Filled.Replay10, "Back 10 seconds", { seekWall(wall - 10_000); bump() })
                        if (!atLive) IconBtn(Icons.Filled.Forward10, "Forward 10 seconds", { seekWall(wall + 10_000); bump() })
                        val li = rememberInteraction()
                        Text("LIVE", Modifier.focusRing(li, RoundedCornerShape(6.dp)).clip(RoundedCornerShape(6.dp)).background(if (atLive) K.live else K.surface2)
                            .clickable(interactionSource = li, indication = null) { goLive(); bump() }.padding(horizontal = 10.dp, vertical = 5.dp), color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                        if (!atLive) Text("−${fmtTime(behind / 1000.0)}", color = K.muted, fontSize = 13.sp)
                        Spacer(Modifier.weight(1f))
                        if (archive && prog != null) KButton("Start over", { seekWall(prog.s); bump() }, icon = Icons.Filled.Replay)
                        IconBtn(Icons.AutoMirrored.Filled.List, "Guide", { menu = "guide" })
                        IconBtn(Icons.Filled.FiberManualRecord, if (recNow != null) "Stop recording" else "Record", { toggleRec(); bump() }, on = recNow != null)
                        IconBtn(Icons.Filled.Subtitles, "Subtitles", { menu = "subs" })
                        IconBtn(Icons.Filled.Audiotrack, "Audio", { menu = "audio" })
                        IconBtn(Icons.Filled.AspectRatio, "Picture", { menu = "picture" })
                    }
                }
            }
        }
    }
    when (menu) {
        "subs" -> PickerDialog("Subtitles", listOf(null to (listOf(TrackChoice("Off", "", false) { disableText(player) }) + trackChoices(player, C.TRACK_TYPE_TEXT)))) { menu = null }
        "audio" -> PickerDialog("Audio", listOf(null to trackChoices(player, C.TRACK_TYPE_AUDIO))) { menu = null }
        "picture" -> PickerDialog("Picture", listOf(null to pictureChoices())) { menu = null }
        "guide" -> ch?.let { c -> ProgrammeDialog(c, onWatch = { f -> menu = null; if (f == null) goLive() else seekWall(f) }) { menu = null } }
    }
}

fun kotlinx.coroutines.CoroutineScope.launchSafe(block: suspend () -> Unit) = launch { runCatching { block() } }
