package com.kolnoa.app.ui.screens

import android.content.Intent
import android.net.Uri
import android.util.Log
import android.view.KeyEvent as AKey
import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.navigation.NavHostController
import com.kolnoa.app.data.*
import com.kolnoa.app.engine.Engine
import com.kolnoa.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.net.URLEncoder

private const val SWITCH_AFTER = 90 // seconds a source gets to start before the next one is tried

private fun playable(s: J) = s.str("url") != null || s.str("infoHash") != null
private fun streamKey(s: J) = s.str("infoHash")?.let { "${it.lowercase()}:${s.int("fileIdx") ?: ""}" } ?: s.str("url") ?: s.str("ytId") ?: s.toString()
fun streamName(s: J) = (s.str("name") ?: s.str("_addonName") ?: "Stream").replace(Regex("\\s*\\n\\s*"), " ")
fun streamDetail(s: J) = (s.str("description") ?: s.str("title") ?: if (s.str("infoHash") != null) "Torrent" else "Direct link").lines().filter { it.isNotBlank() }.take(2).joinToString(" · ")

/** Where the player reads a stream: torrents through the engine, direct links with the addon's headers. */
private fun streamUrl(s: J): Pair<String, Map<String, String>> {
    s.str("infoHash")?.let { hash ->
        val tr = s.strs("sources").filter { it.startsWith("tracker:") }.joinToString("&") { "tr=" + URLEncoder.encode(it, "UTF-8") }
        return "${Engine.BASE}/torrent/${hash.lowercase()}/${s.int("fileIdx") ?: ""}${if (tr.isEmpty()) "" else "?$tr"}" to emptyMap()
    }
    val h = s.obj("behaviorHints")?.obj("proxyHeaders")?.obj("request")?.mapNotNull { (k, v) -> (v as? kotlinx.serialization.json.JsonPrimitive)?.content?.let { k to it } }?.toMap() ?: emptyMap()
    return s.str("url")!! to h
}

private data class Sub(val url: String, val lang: String, val origin: String)

/**
 * Movies and episodes. Picks the source by itself — the resumed stream, then the addons' streams in addon order
 * (same binge group first for the next episode). One that errors or doesn't start within 90 s is replaced by the
 * next; "Source" switches by hand, keeping the position.
 */
@Composable
fun PlayerScreen(nav: NavHostController, type: String, id: String, videoId: String, startArg: Double?, givenB64: String?) {
    val st by Store.state.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    val tv = LocalTv.current
    val scope = rememberCoroutineScope()
    val player = remember { Players.create(ctx) }
    DisposableEffect(Unit) { onDispose { player.release() } }
    Immersive()

    // ---- what to play
    val item = remember { Store.s.library[id] }
    val itemState = item?.obj("state")
    val resuming = itemState?.str("video_id") == videoId && (itemState?.num("timeOffset") ?: 0.0) > 0
    val startAt = remember { mutableDoubleStateOf(startArg ?: if (resuming) itemState?.num("timeOffset") ?: 0.0 else 0.0) }
    val given = remember {
        givenB64?.let(::unb64) ?: if (resuming && startAt.doubleValue > 0) itemState?.obj("lastStream")?.takeIf { it.str("videoId") == videoId }?.obj("stream") else null
    }
    var meta by remember { mutableStateOf<J?>(null) }
    LaunchedEffect(Unit) { meta = runCatching { Addons.meta(st.addons, type, id) }.getOrNull() }
    val videos = remember(meta) { sortVideos(meta?.objs("videos") ?: emptyList()) }
    val video = videos.firstOrNull { it.str("id") == videoId }
    val next = remember(videos) {
        val i = videos.indexOfFirst { it.str("id") == videoId }
        if (i < 0) null else videos.drop(i + 1).firstOrNull { ((it.int("season") ?: 0) == 0) == ((videos[i].int("season") ?: 0) == 0) && released(it) }
    }
    val title = (meta?.str("name") ?: given?.str("name") ?: "") + (video?.let { " · ${episodeLabel(it)} ${it.str("title") ?: it.str("name") ?: ""}" } ?: "")

    var list by remember { mutableStateOf(if (given != null) listOf(given) else null as List<J>?) }
    var idx by remember { mutableIntStateOf(0) }
    var started by remember { mutableStateOf(false) }
    var exhausted by remember { mutableStateOf(false) }
    var left by remember { mutableIntStateOf(SWITCH_AFTER) }
    LaunchedEffect(Unit) {
        if (type == "tv") { if (list == null) list = emptyList(); return@LaunchedEffect } // catch-up / recordings: only the given stream
        val bg = PlayerPrefs.bingeGroup.also { PlayerPrefs.bingeGroup = null }
        val seen = HashSet<String>(given?.let { listOf(streamKey(it)) } ?: emptyList())
        val got = mutableListOf<J>()
        var ready = given != null
        val flushAt = mutableLongStateOf(0L)
        fun flush() {
            ready = true
            val add = got.sortedWith(compareBy({ if (bg != null && it.obj("behaviorHints")?.str("bingeGroup") == bg) 0 else 1 }, { it.int("_o") ?: 0 }, { it.int("_i") ?: 0 })).filter { seen.add(streamKey(it)) }
            got.clear()
            list = (list ?: emptyList()) + add
        }
        launch {
            while (!ready) { delay(250); if (flushAt.longValue in 1..System.currentTimeMillis()) flush() }
        }
        Addons.all(st.addons, "stream", type, videoId) { a, res ->
            val o = st.addons.indexOf(a)
            res?.objs("streams")?.filter(::playable)?.forEachIndexed { i, s -> got += s.with("_addon" to a.transportUrl, "_addonName" to a.name, "_o" to o, "_i" to i) }
            if (ready) flush() else if (got.isNotEmpty() && flushAt.longValue == 0L) flushAt.longValue = System.currentTimeMillis() + 5000 // slower, higher-priority addons get a moment
        }
        flush()
    }
    val stream = list?.getOrNull(idx)
    // Listeners and loops outlive a composition: they read these.
    val streamNow by rememberUpdatedState(stream)
    val nextNow by rememberUpdatedState(next)
    val goNext = {
        nextNow?.let { n ->
            PlayerPrefs.bingeGroup = streamNow?.obj("behaviorHints")?.str("bingeGroup")
            nav.navigate(Routes.player(type, id, n.str("id")!!)) { popUpTo(nav.currentBackStackEntry!!.destination.id) { inclusive = true } }
        }
    }

    // ---- subtitles from addons (+ the stream's own); the profile's language is chosen automatically.
    // An addon file is drawn from the engine's cues (ExtSubtitles), so choosing one never reloads the media.
    var subs by remember { mutableStateOf<List<Sub>>(emptyList()) }
    var subsDone by remember { mutableStateOf(false) }
    var subSel by remember { mutableStateOf<Sub?>(null) }
    var cues by remember { mutableStateOf<List<SubCue>>(emptyList()) }
    LaunchedEffect(stream?.let(::streamKey)) {
        val s = stream ?: return@LaunchedEffect
        subsDone = false
        val (url, _) = streamUrl(s)
        val own = s.objs("subtitles").mapNotNull { x -> x.str("url")?.let { Sub(it, x.str("lang") ?: "und", streamName(s)) } }
        subs = own
        if (type != "tv") {
            val extra = mutableMapOf<String, String>()
            s.obj("behaviorHints")?.str("filename")?.let { extra["filename"] = it }
            Store.videoHash(url)?.let { h -> h.str("hash")?.let { extra["videoHash"] = it }; h.long("size")?.let { extra["videoSize"] = it.toString() } }
            val found = own.toMutableList()
            Addons.all(st.addons, "subtitles", type, videoId, extra) { a, res ->
                res?.objs("subtitles")?.forEach { x -> x.str("url")?.let { found += Sub(it, x.str("lang") ?: "und", a.name) } }
                subs = found.toList()
            }
        }
        subsDone = true
    }
    LaunchedEffect(subSel) {
        cues = emptyList()
        val s = subSel ?: return@LaunchedEffect
        disableText(player) // the file's own subtitles off while an addon's are drawn
        Log.i(PlayerLog.TAG, "external subtitles lang=${s.lang} origin=${s.origin}")
        cues = runCatching {
            Store.subtitleCues(s.url, s.lang).map { it as J }.map { c ->
                SubCue(((c.num("start") ?: 0.0) * 1000).toLong(), ((c.num("end") ?: 0.0) * 1000).toLong(), (c.str("text") ?: "").replace(Regex("</?[ibu]>"), ""))
            }
        }.getOrDefault(emptyList())
    }

    // ---- load the current source
    var loadedKey by remember { mutableStateOf<String?>(null) }
    fun load(keepPosition: Boolean) {
        val s = stream ?: return
        s.str("ytId")?.let { yt ->
            runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$yt"))) }
            nav.popBackStack(); return
        }
        val (url, headers) = streamUrl(s)
        val pos = if (keepPosition) player.currentPosition else (startAt.doubleValue * 1000).toLong()
        player.setMediaSource(Players.source(ctx, url, headers), pos)
        player.prepare()
        player.playWhenReady = true
        loadedKey = streamKey(s)
    }
    LaunchedEffect(stream?.let(::streamKey), idx) {
        if (stream == null) return@LaunchedEffect
        started = false
        load(false)
    }
    // Auto subtitles. The player itself starts the file's own track in the default language (Players.create); otherwise
    // the first addon file in it, as soon as one arrives. The fallback language waits until every addon has answered.
    var autoSubDone by remember(idx) { mutableStateOf(false) }
    LaunchedEffect(subs, subsDone, started) {
        if (autoSubDone || !started) return@LaunchedEffect
        val primary = st.settings.str("subtitlesLanguage")?.takeIf { it.isNotBlank() }
        val secondary = st.settings.str("subtitlesSecondary")?.takeIf { it.isNotBlank() }
        val embedded = player.currentTracks.groups.filter { it.type == C.TRACK_TYPE_TEXT }.flatMap { g -> (0 until g.length).map { g.getTrackFormat(it).language } }
        if (primary == null || embedded.any { sameLang(it, primary) }) { autoSubDone = true; return@LaunchedEffect }
        subs.firstOrNull { sameLang(it.lang, primary) }?.let { subSel = it; autoSubDone = true; return@LaunchedEffect }
        if (!subsDone) return@LaunchedEffect
        autoSubDone = true
        if (secondary == null) return@LaunchedEffect
        if (embedded.any { sameLang(it, secondary) }) player.trackSelectionParameters = player.trackSelectionParameters.buildUpon().setPreferredTextLanguage(secondary).build()
        else subs.firstOrNull { sameLang(it.lang, secondary) }?.let { subSel = it }
    }

    // ---- failures: errors and the 90-second start budget move to the next source
    fun pick(i: Int, auto: Boolean) {
        if (player.currentPosition > 5000) startAt.doubleValue = player.currentPosition / 1000.0
        started = false; exhausted = false
        val n = list?.size ?: 0
        if (i < n) idx = i else if (auto) exhausted = true
    }
    DisposableEffect(Unit) {
        val l = object : Player.Listener {
            override fun onPlayerError(error: PlaybackException) { if (!started || error.errorCode in 2000..2999) pick(idx + 1, true) }
            override fun onIsPlayingChanged(isPlaying: Boolean) { if (isPlaying) started = true }
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_ENDED) {
                    saveNow(player, meta, videoId, given, streamNow, nextNow, finished = true)
                    if (Store.s.settings.str("autoplayNext") != "false") goNext()
                }
            }
        }
        player.addListener(l)
        onDispose { player.removeListener(l) }
    }
    LaunchedEffect(idx, started, exhausted, stream != null) {
        if (started || exhausted || stream == null) return@LaunchedEffect
        for (s in SWITCH_AFTER downTo 0) { left = s; delay(1000) }
        pick(idx + 1, true)
    }

    // ---- clock + progress saving
    var pos by remember { mutableLongStateOf(0L) }
    var dur by remember { mutableLongStateOf(0L) }
    var playing by remember { mutableStateOf(false) }
    var buffering by remember { mutableStateOf(true) }
    LaunchedEffect(Unit) {
        var n = 0
        while (true) {
            pos = player.currentPosition; dur = player.duration.coerceAtLeast(0); playing = player.isPlaying
            buffering = player.playbackState == Player.STATE_BUFFERING || player.playbackState == Player.STATE_IDLE
            if (++n % 20 == 0 && player.isPlaying) saveNow(player, meta, videoId, given, streamNow, nextNow)
            delay(500)
        }
    }
    DisposableEffect(Unit) { onDispose { saveNow(player, meta, videoId, given, streamNow, nextNow) } }

    // ---- controls
    var controls by remember { mutableStateOf(true) }
    var menu by remember { mutableStateOf<String?>(null) }
    var lastInput by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val bump = { controls = true; lastInput = System.currentTimeMillis() }
    LaunchedEffect(lastInput, playing, menu) {
        if (!playing || menu != null) return@LaunchedEffect
        delay(4000); controls = false
    }
    val root = remember { FocusRequester() }
    val playBtn = remember { FocusRequester() }
    LaunchedEffect(controls) { runCatching { if (controls && tv) playBtn.requestFocus() else root.requestFocus() } }
    val swipe = remember { SwipeLevel() }
    val seekBy = { d: Long -> player.seekTo((player.currentPosition + d).coerceIn(0, if (player.duration > 0) player.duration - 1000 else Long.MAX_VALUE)); bump() }
    val toggle = { if (player.isPlaying) player.pause() else player.play(); bump() }
    BackHandler {
        when {
            menu != null -> menu = null
            tv && controls && playing -> controls = false
            else -> nav.popBackStack()
        }
    }

    Box(
        Modifier.fillMaxSize().background(Color.Black)
            .focusRequester(root).focusable()
            .onPreviewKeyEvent { e ->
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when (e.nativeKeyEvent.keyCode) {
                    AKey.KEYCODE_MEDIA_PLAY_PAUSE, AKey.KEYCODE_MEDIA_PLAY, AKey.KEYCODE_MEDIA_PAUSE -> { toggle(); true }
                    AKey.KEYCODE_MEDIA_FAST_FORWARD -> { seekBy(30_000); true }
                    AKey.KEYCODE_MEDIA_REWIND -> { seekBy(-30_000); true }
                    AKey.KEYCODE_DPAD_LEFT -> if (!controls) { seekBy(-10_000); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_RIGHT -> if (!controls) { seekBy(10_000); true } else { bump(); false }
                    AKey.KEYCODE_DPAD_CENTER, AKey.KEYCODE_ENTER, AKey.KEYCODE_DPAD_UP, AKey.KEYCODE_DPAD_DOWN -> if (!controls) { bump(); true } else { bump(); false }
                    AKey.KEYCODE_BACK, AKey.KEYCODE_ESCAPE -> false // Back must not re-show the controls it is about to hide
                    else -> { bump(); false }
                }
            }
            .pointerInput(Unit) {
                detectTapGestures(
                    onTap = { if (menu == null) { controls = !controls; lastInput = System.currentTimeMillis() } },
                    onDoubleTap = { o -> val w = size.width; if (o.x < w / 3) seekBy(-10_000) else if (o.x > w * 2 / 3) seekBy(10_000) else toggle() },
                )
            }
            .swipeLevels(ctx, swipe, !tv),
    ) {
        VideoSurface(player, Modifier.fillMaxSize(), (st.settings.num("subtitlesSize") ?: 100.0).toFloat() / 100f, raised = controls)
        ExtSubtitles(player, cues, (st.settings.num("subtitlesSize") ?: 100.0).toFloat() / 100f, raised = controls, Modifier.fillMaxSize())
        SwipeLevelBar(swipe)

        if ((buffering || !started) && !exhausted) CircularProgressIndicator(Modifier.align(Alignment.Center).size(56.dp), color = K.accent)
        if (list != null && list!!.isEmpty()) Empty("No sources found", "None of your addons has a stream for this title.", Modifier.align(Alignment.Center))
        if (list == null) Text("Finding a source…", Modifier.align(Alignment.Center).padding(top = 110.dp), color = K.muted)
        if (exhausted) Column(Modifier.align(Alignment.Center).clip(RoundedCornerShape(14.dp)).background(K.surface).padding(20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text("No source would play", fontWeight = FontWeight.Bold, color = K.text, fontSize = 20.sp)
            Text("Every source was tried. Pick one by hand, or try again.", color = K.muted)
            Row(Modifier.padding(top = 12.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KButton("Try again", { pick(0, false) }, primary = true)
                KButton("Sources", { menu = "source" })
            }
        }
        // Small corner note while a source is being tried.
        if (stream != null && !started && !exhausted) Column(
            Modifier.align(Alignment.BottomStart).padding(start = 24.dp, bottom = if (controls) 130.dp else 24.dp)
                .clip(RoundedCornerShape(10.dp)).background(K.surface.copy(alpha = 0.9f)).padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Text("Source ${idx + 1} of ${list?.size ?: 1} · ${streamName(stream)}", color = K.text, fontSize = 13.sp)
            if ((list?.size ?: 0) > idx + 1) Text("Trying the next one in ${left}s", color = K.muted, fontSize = 12.sp)
        }

        AnimatedVisibility(controls, Modifier.fillMaxSize(), enter = fadeIn(), exit = fadeOut()) {
            Box(Modifier.fillMaxSize()) {
                Row(
                    Modifier.fillMaxWidth().background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent))).padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconBtn(Icons.AutoMirrored.Filled.ArrowBack, "Back", { nav.popBackStack() })
                    Text(title, Modifier.padding(start = 8.dp), color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                Column(
                    Modifier.align(Alignment.BottomCenter).fillMaxWidth().background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xDD000000))))
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                ) {
                    SeekRow(pos, dur) { player.seekTo(it); bump() }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        IconBtn(if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow, if (playing) "Pause" else "Play", toggle, Modifier.focusRequester(playBtn))
                        IconBtn(Icons.Filled.Replay10, "Back 10 seconds", { seekBy(-10_000) })
                        IconBtn(Icons.Filled.Forward10, "Forward 10 seconds", { seekBy(10_000) })
                        if (next != null) IconBtn(Icons.Filled.SkipNext, "Next episode", { saveNow(player, meta, videoId, given, stream, next); goNext() })
                        Spacer(Modifier.weight(1f))
                        KButton("Source ${idx + 1}/${list?.size ?: 1}", { menu = "source" })
                        IconBtn(Icons.Filled.Subtitles, "Subtitles", { menu = "subs" })
                        IconBtn(Icons.Filled.Audiotrack, "Audio", { menu = "audio" })
                        IconBtn(Icons.Filled.Tune, "Picture and speed", { menu = "picture" })
                    }
                }
            }
        }
        if (dur > 0 && next != null && dur - pos in 1..45_000 && controls.not()) KButton("Next: ${episodeLabel(next)}", { saveNow(player, meta, videoId, given, stream, next); goNext() }, Modifier.align(Alignment.BottomEnd).padding(24.dp), Icons.Filled.SkipNext, primary = true)
    }

    when (menu) {
        "source" -> PickerDialog("Source", listOf(null to (list ?: emptyList()).mapIndexed { i, s ->
            TrackChoice(streamName(s), streamDetail(s), i == idx) { if (i != idx) pick(i, false) }
        })) { menu = null }
        "subs" -> PickerDialog("Subtitles", buildList {
            add(null to listOf(TrackChoice("Off", "", false) { subSel = null; disableText(player) }))
            add("In the video" to trackChoices(player, C.TRACK_TYPE_TEXT).map { c -> c.copy(selected = c.selected && subSel == null) { subSel = null; c.apply() } })
            subs.groupBy { langName(it.lang) }.toSortedMap(compareBy({ l -> if (st.settings.str("subtitlesLanguage")?.let { langName(it) } == l) 0 else 1 }, { it })).forEach { (lang, l) ->
                add(lang to l.map { s -> TrackChoice(s.origin, lang, s == subSel) { subSel = s } })
            }
        }) { menu = null }
        "audio" -> PickerDialog("Audio", listOf(null to trackChoices(player, C.TRACK_TYPE_AUDIO))) { menu = null }
        "picture" -> PickerDialog("Picture and speed", listOf("Picture" to pictureChoices(), "Speed" to speedChoices(player))) { menu = null }
    }
}

private fun saveNow(player: Player, meta: J?, videoId: String, given: J?, stream: J?, next: J?, finished: Boolean = false) {
    val m = meta ?: return
    if (m.str("type") == "tv" || (m.str("id") ?: "").startsWith("iptv:")) return
    val d = player.duration
    val t = player.currentPosition
    if (d <= 0 || (t < 5000 && !finished)) return
    val clean = stream?.let { JsonObject(it.filterKeys { k -> k != "_o" && k != "_i" }) }
    if (finished || t.toDouble() / d > 0.9) Store.finishVideo(m, videoId, next?.str("id"))
    else Store.saveProgress(m, videoId, t / 1000.0, d / 1000.0, clean ?: given)
}

/** Position bar with times; dragging previews, release seeks. */
@Composable
fun SeekRow(pos: Long, dur: Long, onSeek: (Long) -> Unit) {
    var scrub by remember { mutableStateOf<Float?>(null) }
    if (dur <= 0) return
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(fmtTime((scrub?.toDouble() ?: pos / 1000.0)), color = Color.White, fontSize = 13.sp)
        Slider(
            value = scrub ?: (pos / 1000f), valueRange = 0f..(dur / 1000f).coerceAtLeast(1f),
            onValueChange = { scrub = it }, onValueChangeFinished = { scrub?.let { onSeek((it * 1000).toLong()) }; scrub = null },
            modifier = Modifier.weight(1f).padding(horizontal = 12.dp),
            colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = K.accent, inactiveTrackColor = Color(0x55FFFFFF)),
        )
        Text(fmtTime(dur / 1000.0), color = Color.White, fontSize = 13.sp)
    }
}
