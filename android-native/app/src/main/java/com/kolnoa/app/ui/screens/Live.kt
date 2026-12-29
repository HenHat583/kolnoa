package com.kolnoa.app.ui.screens

import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.em
import androidx.compose.ui.viewinterop.AndroidView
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
    // BobTV's panel (LivePlayer.kt): after every zap and on OK / ◀ ▶, the channels as a strip of tiles with the one playing in the
    // middle, the channel's name, what is on and what comes next; it goes after 5 s. OK on the channel playing: the guide over the
    // video, which goes on in the corner.
    if (tv) com.kolnoa.app.ui.bob.UI.initFit(ctx) else com.kolnoa.app.ui.bob.UI.init(ctx, false) // (BobTV: half-dp on a phone)
    var panel by remember { mutableStateOf(true) }
    var panelAt by remember { mutableLongStateOf(System.currentTimeMillis()) }
    var guideOn by remember { mutableStateOf(false) }
    val stay = { panelAt = System.currentTimeMillis() }
    LaunchedEffect(chId) { panel = true; stay() }
    LaunchedEffect(panel, panelAt, error) { if (panel && error == null) { delay(5000); panel = false } }
    val zapIds = remember(zapList) { zapList.take(400).mapNotNull { it.str("id") } }
    val guideV = rememberGuideFeed(zapIds, 24 * 3600_000L)
    val minute = rememberMinute()
    val tiles = remember { HashMap<String, com.kolnoa.app.ui.bob.TileArt>() }
    var redraw by remember { mutableIntStateOf(0) }
    LaunchedEffect(guideV, minute) { for (a in tiles.values) a.programme(); redraw++ }
    var told by remember { mutableStateOf<String?>(null) } // the tile the remote rests on: its words are shown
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
        when { menu != null -> menu = null; guideOn -> { guideOn = false; panel = true; stay() }; controls && tv -> controls = false; panel && tv && error == null -> panel = false; else -> nav.popBackStack() }
    }
    var opening by remember { mutableStateOf(false) } // the key that brought the panel up isn't a press on it
    val swipe = remember { SwipeLevel() }

    Box(
        Modifier.fillMaxSize().background(Color.Black).onFocusChanged { hasFocus = it.hasFocus }.focusRequester(root).focusable()
            .onPreviewKeyEvent { e ->
                if (menu != null) return@onPreviewKeyEvent false // a dialog has the keys
                val k = e.nativeKeyEvent.keyCode
                val down = e.type == KeyEventType.KeyDown
                if (k == AKey.KEYCODE_GUIDE || k == AKey.KEYCODE_MENU) { if (down && e.nativeKeyEvent.repeatCount == 0) { guideOn = !guideOn; if (!guideOn) { panel = true; stay() } }; return@onPreviewKeyEvent true }
                // (over the guide the keys are the guide's)
                if (guideOn) return@onPreviewKeyEvent false
                if (!controls && (k == AKey.KEYCODE_DPAD_CENTER || k == AKey.KEYCODE_ENTER || k == AKey.KEYCODE_NUMPAD_ENTER || k == AKey.KEYCODE_DPAD_LEFT || k == AKey.KEYCODE_DPAD_RIGHT)) {
                    if (!panel) { if (down) { panel = true; stay(); opening = true } else opening = false; return@onPreviewKeyEvent true }
                    if (down) { if (e.nativeKeyEvent.repeatCount == 0) opening = false; stay() } else if (opening) { opening = false; return@onPreviewKeyEvent true }
                    return@onPreviewKeyEvent false
                }
                if (!down) return@onPreviewKeyEvent false
                if (k in AKey.KEYCODE_0..AKey.KEYCODE_9) { digits = (digits + (k - AKey.KEYCODE_0)).takeLast(4); return@onPreviewKeyEvent true }
                when (k) {
                    AKey.KEYCODE_CHANNEL_UP, AKey.KEYCODE_PAGE_UP, AKey.KEYCODE_MEDIA_NEXT -> { zap(1); true }
                    AKey.KEYCODE_CHANNEL_DOWN, AKey.KEYCODE_PAGE_DOWN, AKey.KEYCODE_MEDIA_PREVIOUS -> { zap(-1); true }
                    AKey.KEYCODE_MEDIA_PLAY_PAUSE, AKey.KEYCODE_MEDIA_PLAY, AKey.KEYCODE_MEDIA_PAUSE -> { toggle(); true }
                    AKey.KEYCODE_MEDIA_REWIND -> { seekWall(wall - 30_000); bump(); true }
                    AKey.KEYCODE_MEDIA_FAST_FORWARD -> { if (!atLive) seekWall(wall + 30_000); bump(); true }
                    AKey.KEYCODE_MEDIA_RECORD -> { toggleRec(); true }
                    AKey.KEYCODE_INFO -> { panel = false; bump(); true } // Kolnoa's controls: pause, time-shift, record, tracks
                    AKey.KEYCODE_LAST_CHANNEL -> { last(); true }
                    AKey.KEYCODE_DPAD_UP -> if (!controls) { zap(1); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_DOWN -> if (!controls) { zap(-1); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_LEFT, AKey.KEYCODE_DPAD_RIGHT -> { bump(); false }
                    AKey.KEYCODE_DPAD_CENTER, AKey.KEYCODE_ENTER -> { bump(); false } // controls up: the focused button has it
                    AKey.KEYCODE_BACK, AKey.KEYCODE_ESCAPE -> false // Back must not re-show the controls it is about to hide
                    else -> { bump(); false }
                }
            }
            .pointerInput(Unit) {
                detectTapGestures(
                    onTap = { if (menu == null && !guideOn) { if (controls) controls = false else { panel = !panel; stay() } } },
                    onDoubleTap = { o -> val w = size.width; if (o.x < w / 3) seekWall(wall - 10_000) else if (o.x > w * 2 / 3 && !atLive) seekWall(wall + 10_000) else toggle() },
                )
            }
            .swipeLevels(ctx, swipe, !tv) { dy -> if (Math.abs(dy) > 120 && !guideOn) zap(if (dy < 0) 1 else -1) },
    ) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            // (the guide over the channel: the picture goes on in the corner, as BobTV)
            val vh = maxHeight * (if (tv) 0.27f else 0.30f)
            val vm = if (guideOn) Modifier.align(Alignment.TopEnd).padding(top = bd(if (tv) 54 else 28), end = bd(if (tv) 80 else 48)).size(vh * 16f / 9f, vh) else Modifier.fillMaxSize()
            VideoSurface(player, vm, (st.settings.num("subtitlesSize") ?: 100.0).toFloat() / 100f, raised = controls)
        }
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

        val panelA by animateFloatAsState(if (panel && !controls && !guideOn && menu == null) 1f else 0f, tween(if (panel) 180 else 220), label = "panel")
        if (panelA > 0f) LivePanel(zapList, chId, told ?: chId, tiles, redraw, guideV, Modifier.graphicsLayer { alpha = panelA },
            onTell = { told = it; stay() }, onPick = { id -> if (id == chId && error == null) { if (tv) guideOn = true else panel = false } else tune(id) },
            onGuide = { guideOn = true }, onMore = { panel = false; bump() }, visible = panel)
        if (guideOn) GuideOver(zapList, chId, guideV, onOpen = { id -> guideOn = false; if (id != chId) tune(id) else { panel = true; stay() } },
            onLeave = { guideOn = false; panel = true; stay() }, onWatchFrom = { id, f -> guideOn = false; if (id != chId) tune(id); from = f })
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
                        IconBtn(Icons.Rounded.FormatListNumbered, "Channels", { controls = false; panel = true; stay() })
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
    }
    when (menu) {
        "subs" -> PickerDialog("Subtitles", listOf(null to (listOf(TrackChoice("Off", "", false) { disableText(player) }) + trackChoices(player, C.TRACK_TYPE_TEXT)))) { menu = null }
        "audio" -> PickerDialog("Audio", listOf(null to trackChoices(player, C.TRACK_TYPE_AUDIO))) { menu = null }
        "picture" -> PickerDialog("Picture", listOf(null to pictureChoices())) { menu = null }
        "guide" -> ch?.let { c -> ProgrammeDialog(c, onWatch = { f -> menu = null; if (f == null) goLive() else seekWall(f) }) { menu = null } }
    }
}

/**
 * BobTV's panel over the playing channel: a strip of channel tiles at the bottom with the one playing in the middle, above it LIVE,
 * the name of the channel the remote rests on, what is on there and what comes next; at the right "OK again: TV guide" (TV) or
 * the buttons (phone). ◀ ▶ walk the strip, OK switches, OK on the channel playing opens the guide.
 */
@Composable
private fun LivePanel(list: List<J>, chId: String, toldId: String, tiles: HashMap<String, com.kolnoa.app.ui.bob.TileArt>, redraw: Int, guideV: Int, modifier: Modifier,
                      onTell: (String) -> Unit, onPick: (String) -> Unit, onGuide: () -> Unit, onMore: () -> Unit, visible: Boolean) {
    val tv = LocalTv.current
    val at = list.indexOfFirst { it.str("id") == chId }.coerceAtLeast(0)
    val state = rememberLazyListState()
    val here = remember { FocusRequester() }
    val tileW = 236
    val tileH = tileW * 9 / 16 + com.kolnoa.app.ui.bob.TileArt.NAME
    // the tile of the channel playing in the middle of the strip (and the remote on it)
    BoxWithConstraints(modifier.fillMaxSize()) {
        val mid = with(LocalDensity.current) { ((maxWidth.toPx() - com.kolnoa.app.ui.bob.UI.pf(tileW)) / 2 - com.kolnoa.app.ui.bob.UI.pf(80)).toInt() }
        LaunchedEffect(chId, visible) { if (visible) { state.animateScrollToItem(at, -mid); if (tv) runCatching { here.requestFocus() } } }
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(bd(680)).background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xC8050609), Color(0xF5050609)))))
        val ch = list.firstOrNull { it.str("id") == toldId } ?: list.getOrNull(at)
        if (ch != null) {
            val id = ch.str("id")!!
            guideV.hashCode(); redraw.hashCode()
            val now = System.currentTimeMillis()
            val on = com.kolnoa.app.ui.bob.Guide.at(id, now)
            val next = com.kolnoa.app.ui.bob.Guide.next(id, now)
            val nowLine = on?.let { com.kolnoa.app.ui.bob.span(it) + "   " + it.title } ?: com.kolnoa.app.ui.bob.Guide.line(id)
            Column(Modifier.align(Alignment.BottomStart).padding(start = bd(80), end = bd(if (tv) 420 else 640), bottom = bd(tileH + 36 + 20 + 6))) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("LIVE", Modifier.clip(RoundedCornerShape(bd(10))).background(Color(com.kolnoa.app.ui.bob.GuideView.LIVE_RED)).padding(horizontal = bd(14), vertical = bd(7)),
                        color = Color.White, fontSize = bs(22), fontFamily = bobBold, letterSpacing = 0.06.em)
                    Text(ch.str("name") ?: "", Modifier.padding(start = bd(20)), color = Color.White, fontSize = bs(46), fontFamily = bobBlack, letterSpacing = (-0.02).em, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                val ltr = androidx.compose.ui.text.TextStyle(textDirection = androidx.compose.ui.text.style.TextDirection.Ltr)
                if (nowLine.isNotEmpty()) Text(nowLine, Modifier.padding(top = bd(12)), color = Color(com.kolnoa.app.ui.bob.Theme.FG), fontSize = bs(30), fontFamily = bobMedium, maxLines = 1, overflow = TextOverflow.Ellipsis, style = ltr)
                if (next != null) Text("Next  " + com.kolnoa.app.ui.bob.clock(next.from) + "   " + next.title, Modifier.padding(top = bd(8)), color = Color(com.kolnoa.app.ui.bob.Theme.NAV), fontSize = bs(25), fontFamily = bobSans, maxLines = 1, overflow = TextOverflow.Ellipsis, style = ltr)
            }
        }
        Row(Modifier.align(Alignment.BottomEnd).padding(end = bd(80), bottom = bd(tileH + 36 + 20 + 10)), verticalAlignment = Alignment.CenterVertically) {
            if (tv) Text("OK again: TV guide\nInfo: more", color = Color(com.kolnoa.app.ui.bob.Theme.NAV), fontSize = bs(24), fontFamily = bobMedium, textAlign = TextAlign.Center)
            else {
                Text("More", Modifier.padding(end = bd(20)).clip(RoundedCornerShape(bd(40))).background(Color(0x33FFFFFF)).clickable(onClick = onMore).padding(horizontal = bd(32), vertical = bd(18)), color = Color.White, fontSize = bs(28), fontFamily = bobMedium)
                Text("TV guide", Modifier.clip(RoundedCornerShape(bd(40))).background(Color(0x33FFFFFF)).clickable(onClick = onGuide).padding(horizontal = bd(32), vertical = bd(18)), color = Color.White, fontSize = bs(28), fontFamily = bobMedium)
            }
        }
        androidx.compose.foundation.lazy.LazyRow(Modifier.align(Alignment.BottomStart).padding(bottom = bd(20)).fillMaxWidth().height(bd(tileH + 36)), state = state,
            contentPadding = PaddingValues(horizontal = bd(80), vertical = bd(18)), horizontalArrangement = Arrangement.spacedBy(bd(22))) {
            itemsIndexed(list, key = { _, c -> c.str("id")!! }) { n, c ->
                val id = c.str("id")!!
                val art = tiles.getOrPut(id) { com.kolnoa.app.ui.bob.TileArt(com.kolnoa.app.ui.bob.Live.of(c)) { } }
                BobTile(art, id == chId, redraw, Modifier.size(bd(tileW), bd(tileH)).then(if (n == at) Modifier.focusRequester(here) else Modifier), { onPick(id) }, null, onFocus = { onTell(id) })
            }
        }
    }
}

/** The whole guide over the playing channel (BobTV): the programme looked at at the top left, the picture in the corner, the guide under it. */
@Composable
private fun GuideOver(list: List<J>, chId: String, guideV: Int, onOpen: (String) -> Unit, onLeave: () -> Unit, onWatchFrom: (String, Long) -> Unit) {
    val tv = LocalTv.current
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var looked by remember { mutableStateOf<Pair<com.kolnoa.app.ui.bob.Live.Channel, com.kolnoa.app.ui.bob.Guide.Item?>?>(null) }
    var view by remember { mutableStateOf<com.kolnoa.app.ui.bob.GuideView?>(null) }
    val channels = remember(list) { list.take(400).map { com.kolnoa.app.ui.bob.Live.of(it) } }
    LaunchedEffect(view, channels) { view?.show(channels, chId); if (tv) { delay(80); view?.requestFocus() } }
    LaunchedEffect(view, guideV) { view?.fresh() }
    BoxWithConstraints(Modifier.fillMaxSize().pointerInput(Unit) { detectTapGestures { } }) {
        val edge = bd(if (tv) 80 else 48)
        val top = bd(if (tv) 54 else 28)
        val vh = maxHeight * (if (tv) 0.27f else 0.30f)
        val vw = vh * 16f / 9f
        BobGuideHead(looked?.first, looked?.second, !tv, Modifier.padding(start = edge, top = top, end = edge + vw + bd(40)).height(vh))
        // the picture in the corner: a tap goes back to it
        Box(Modifier.align(Alignment.TopEnd).padding(top = top, end = edge).size(vw, vh).clickable(remember { MutableInteractionSource() }, null) { onLeave() }) {
            if (!tv) Box(Modifier.align(Alignment.BottomEnd).padding(bd(12)).size(bd(56)).clip(CircleShape).background(Color(0x99000000)), contentAlignment = Alignment.Center) {
                Icon(Icons.Rounded.OpenInFull, "Back to the channel", tint = Color.White, modifier = Modifier.size(bd(30)))
            }
        }
        AndroidView({ cx ->
            com.kolnoa.app.ui.bob.GuideView(cx, !tv).also { g ->
                g.archive = { (it.j.int("archive") ?: 0) * 86_400_000L }
                g.leave = onLeave
                g.look = { c, i -> looked = c to i }
                g.open = { onOpen(it.id) }
                g.choose = { c, i ->
                    val now = System.currentTimeMillis()
                    when {
                        i == null || (i.from <= now && now < i.to) -> onOpen(c.id)
                        i.to <= now -> if ((c.j.int("archive") ?: 0) > 0) onWatchFrom(c.id, i.from) else onOpen(c.id)
                        else -> scope.launch {
                            val recs = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(emptyList())
                            toggleRecording(ctx, c.id, Prog(i.from, i.to, i.title, i.wall, i.about), recFor(recs, c.id, i.from, i.to))
                        }
                    }
                }
                view = g
            }
        }, Modifier.padding(start = edge, top = top + vh + bd(20)).fillMaxSize())
    }
}

fun kotlinx.coroutines.CoroutineScope.launchSafe(block: suspend () -> Unit) = launch { runCatching { block() } }
