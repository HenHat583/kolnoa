package com.kolnoa.app.ui.screens

import androidx.compose.ui.graphics.graphicsLayer
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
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

/** Cinemeta sends some names HTML-escaped ("Judith O&apos;Dea"). */
fun unescapeHtml(s: String) = s.replace("&apos;", "'").replace("&#39;", "'").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
fun episodeLabel(v: J?) = if (v?.int("season") != null) "S${v.int("season")}E${v.int("episode") ?: v.int("number") ?: 0}" else ""
fun releasedOf(v: J) = v.str("released") ?: v.str("firstAired")
fun sortVideos(videos: List<J>) = videos.sortedWith(compareBy<J>({ it.int("season") ?: 0 }, { it.int("episode") ?: it.int("number") ?: 0 }, { releasedOf(it) ?: "" }))
fun released(v: J) = releasedOf(v)?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() <= System.currentTimeMillis() }.getOrDefault(true) } ?: true

@Composable
fun DetailScreen(nav: NavHostController, type: String, id: String, focusVideo: String?) {
    val st by Store.state.collectAsStateWithLifecycle()
    var meta by remember { mutableStateOf<J?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(type, id) { runCatching { Addons.meta(st.addons, type, id) }.onSuccess { meta = it }.onFailure { error = it.message } }
    LaunchedEffect(id) { Store.refreshLibrary() } // where another device stopped (Stremio account sync)
    val m = meta
    if (m == null) {
        Box(Modifier.fillMaxSize()) {
            if (error != null) Empty("Couldn't load details", error) else Loading(modifier = Modifier.align(Alignment.Center))
        }
        return
    }
    val tv = LocalTv.current
    val item = st.library[id]
    val state = item?.obj("state")
    val videos = remember(m) { sortVideos(m.objs("videos")) }
    val series = videos.isNotEmpty() && !(videos.size == 1 && videos[0].str("id") == m.str("id"))
    val movieVideo = m.obj("behaviorHints")?.str("defaultVideoId") ?: if (videos.size == 1) videos[0].str("id")!! else m.str("id")!!
    val watched = state?.strs("watched")?.toSet() ?: emptySet()
    // The episode to offer: one being watched / up next, else the first unwatched.
    val current = videos.firstOrNull { it.str("id") == (focusVideo ?: state?.str("video_id")) }
        ?: videos.firstOrNull { (it.int("season") ?: 0) != 0 && it.str("id") !in watched && released(it) } // the specials come last
        ?: videos.firstOrNull { it.str("id") !in watched && released(it) }
    val playId = if (series) current?.str("id") else movieVideo
    val resume = if (playId != null && state?.str("video_id") == playId) state.num("timeOffset") ?: 0.0 else 0.0
    val playFocus = remember { FocusRequester() }
    LaunchedEffect(m) { if (tv) runCatching { playFocus.requestFocus() } }
    val ctx = LocalContext.current
    LaunchedEffect(m) { Ambient.art = backdropOf(m) ?: m.str("poster") }
    val text = if (tv) Modifier.widthIn(max = 500.dp) else Modifier

    val info: @Composable ColumnScope.() -> Unit = {
        TitleLogo(m, if (tv) 88.dp else 80.dp, text.arrive(0), if (tv) 40 else 32)
        Box(Modifier.arrive(1)) { Facts(m, 4) }
        m.str("description")?.let { Text(it, text.arrive(2), color = K.soft, fontSize = if (tv) 15.sp else 14.sp, lineHeight = 21.sp, maxLines = if (!tv) 8 else if (series) 2 else 4, overflow = TextOverflow.Ellipsis) }
        val cast = m.strs("cast").ifEmpty { m.objs("links").filter { it.str("category") == "Cast" }.mapNotNull { it.str("name") } }.map(::unescapeHtml)
        if (cast.isNotEmpty()) Text("Starring " + cast.take(if (tv) 4 else 6).joinToString(", "), text.arrive(3), color = K.dim, fontSize = 13.sp, maxLines = if (tv) 1 else 2, overflow = TextOverflow.Ellipsis)
        // TV: one row the remote scrolls through; phone: wraps, so no button is cut off at the edge.
        FlowRow(Modifier.padding(top = 6.dp).arrive(4).then(if (tv) Modifier.horizontalScroll(rememberScrollState()) else Modifier),
            horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp), maxLines = if (tv) 1 else Int.MAX_VALUE) {
            if (playId != null) {
                val label = (if (series) episodeLabel(current) + " · " else "") + if (resume > 5) "Resume ${fmtTime(resume)}" else "Play"
                KButton(label, { nav.navigate(Routes.player(type, id, playId)) }, Modifier.focusRequester(playFocus), Icons.Rounded.PlayArrow, primary = true)
                if (resume > 5) KButton("Start over", { nav.navigate(Routes.player(type, id, playId, 0.0)) }, icon = Icons.Rounded.Replay)
            }
            if (!tv && !series && playId != null) DownloadButton(m, type, playId, m.str("name") ?: "")
            val inLib = item != null && !item.bool("removed")
            KButton("My List", { if (inLib) Store.removeFromLibrary(id) else Store.addToLibrary(m) }, icon = if (inLib) Icons.Rounded.Check else Icons.Rounded.Add)
            if (!series) KButton(if (movieVideo in watched) "Watched" else "Mark watched", { Store.setWatched(m, listOf(movieVideo), movieVideo !in watched) }, icon = if (movieVideo in watched) Icons.Rounded.CheckCircle else Icons.Rounded.Done)
            val trailer = m.objs("trailerStreams").firstOrNull()?.str("ytId") ?: m.objs("trailers").firstOrNull()?.str("source")
            if (trailer != null) KButton("Trailer", { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$trailer"))) } }, icon = Icons.Rounded.Movie)
        }
    }

    Box(Modifier.fillMaxSize()) {
        if (tv) {
            Backdrop(m, Modifier.fillMaxWidth(0.94f).fillMaxHeight(if (series) 0.8f else 1f).align(Alignment.TopEnd))
            Column(Modifier.fillMaxSize().padding(top = 24.dp)) {
                Column(Modifier.weight(1f).padding(start = 56.dp), verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.Bottom), content = info)
                if (series) Episodes(nav, m, type, id, videos, current, watched, state, 56.dp) else Spacer(Modifier.height(56.dp))
            }
        } else {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 32.dp)) {
                item {
                    Box {
                        FadeImage(large(backdropOf(m)) ?: m.str("poster"), null, Modifier.fillMaxWidth().height(400.dp).melt(0.4f), Alignment.TopCenter)
                        Column(Modifier.padding(start = 20.dp, end = 20.dp, top = 230.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = info)
                    }
                }
                if (series) item { Episodes(nav, m, type, id, videos, current, watched, state, 20.dp) }
            }
            IconBtn(Icons.AutoMirrored.Rounded.ArrowBack, "Back", { nav.popBackStack() }, Modifier.windowInsetsPadding(WindowInsets.statusBars).padding(8.dp).background(Color(0x730A0B0E), CircleShape))
        }
    }
}

/** An episode's picture; the show's own, dimmed, where there is none. */
@Composable
fun Still(v: J, m: J) {
    var bad by remember(v) { mutableStateOf(false) }
    val own = v.str("thumbnail").takeIf { !bad }
    FadeImage(own ?: backdropOf(m), null, Modifier.fillMaxSize().graphicsLayer { alpha = if (own != null) 1f else 0.45f }, onError = { bad = true })
}

/** The seasons, and the chosen one's episodes: a shelf of stills on a TV, a list on a phone. */
@Composable
private fun Episodes(nav: NavHostController, m: J, type: String, id: String, videos: List<J>, current: J?, watched: Set<String>, state: J?, start: Dp) {
    val tv = LocalTv.current
    val seasons = remember(m) { videos.map { it.int("season") ?: 0 }.distinct().sortedWith(compareBy({ it == 0 }, { it })) }
    var season by rememberSaveable { mutableIntStateOf(current?.int("season") ?: seasons.first()) }
    val list = videos.filter { (it.int("season") ?: 0) == season }
    Column(Modifier.padding(top = if (tv) 16.dp else 26.dp)) {
        LazyRow(state = rememberLazyListState((seasons.indexOf(season) - 1).coerceAtLeast(0)), horizontalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(start = start - 2.dp, end = 40.dp)) {
            items(seasons) { s -> Chip(if (s == 0) "Specials" else "Season $s", s == season, { season = s }) }
        }
        val still: @Composable (J, Modifier) -> Unit = { v, mod ->
            val vid = v.str("id")!!
            Box(mod.aspectRatio(16f / 9f).clip(RoundedCornerShape(12.dp)).background(K.surface2)) {
                Still(v, m)
                if (state?.str("video_id") == vid && (state.num("timeOffset") ?: 0.0) > 0)
                    Progress(((state.num("timeOffset") ?: 0.0) / (state.num("duration") ?: 1.0)).toFloat(), Modifier.align(Alignment.BottomStart).padding(10.dp).fillMaxWidth())
            }
        }
        val seen: @Composable (J) -> Unit = { v ->
            val on = v.str("id") in watched
            IconBtn(if (on) Icons.Rounded.CheckCircle else Icons.Outlined.RadioButtonUnchecked, if (on) "Watched" else "Mark watched", { Store.setWatched(m, listOf(v.str("id")!!), !on) }, size = 34.dp, tint = if (on) K.text else K.dim)
        }
        fun title(v: J) = "${v.int("episode") ?: v.int("number") ?: ""}. ${v.str("title") ?: v.str("name") ?: ""}"
        fun date(v: J) = releasedOf(v)?.let { r -> runCatching { java.time.Instant.parse(r) }.getOrNull() }?.let { java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy").withZone(java.time.ZoneId.systemDefault()).format(it) }
        key(season) {
            if (tv) Shelf(start, rememberLazyListState(list.indexOf(current).coerceAtLeast(0))) {
                items(list, key = { it.str("id")!! }) { v ->
                    Column(Modifier.width(224.dp)) {
                        val i = rememberInteraction()
                        still(v, Modifier.fillMaxWidth().focusRing(i).clickable(interactionSource = i, indication = null, onClickLabel = title(v)) { nav.navigate(Routes.player(type, id, v.str("id")!!)) })
                        Row(Modifier.padding(top = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(title(v), Modifier.weight(1f), color = if (released(v)) K.text else K.dim, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            seen(v)
                        }
                        Text(v.str("overview") ?: date(v) ?: "", color = K.muted, fontSize = 12.sp, lineHeight = 16.sp, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                }
            } else Column(Modifier.padding(horizontal = start - 6.dp, vertical = 10.dp)) {
                list.forEach { v ->
                    val i = rememberInteraction()
                    Column(Modifier.fillMaxWidth().focusRing(i, lift = 1.02f).clickable(interactionSource = i, indication = null) { nav.navigate(Routes.player(type, id, v.str("id")!!)) }.padding(6.dp, 9.dp)) {
                        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                            still(v, Modifier.width(136.dp))
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(title(v), color = if (released(v)) K.text else K.dim, fontSize = 15.sp, lineHeight = 19.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                                date(v)?.let { Text(it, color = K.dim, fontSize = 12.sp) }
                            }
                            if (released(v)) DownloadButton(m, type, v.str("id")!!, "${episodeLabel(v)} ${v.str("title") ?: v.str("name") ?: ""}", icon = true)
                            seen(v)
                        }
                        v.str("overview")?.let { Text(it, Modifier.padding(top = 8.dp), color = K.muted, fontSize = 13.sp, lineHeight = 18.sp, maxLines = 3, overflow = TextOverflow.Ellipsis) }
                    }
                }
            }
        }
    }
}
