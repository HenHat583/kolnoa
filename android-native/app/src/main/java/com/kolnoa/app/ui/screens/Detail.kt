package com.kolnoa.app.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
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
        ?: videos.firstOrNull { it.str("id") !in watched && released(it) }
    val playId = if (series) current?.str("id") else movieVideo
    val resume = if (playId != null && state?.str("video_id") == playId) state.num("timeOffset") ?: 0.0 else 0.0
    val playFocus = remember { FocusRequester() }
    LaunchedEffect(m) { if (tv) runCatching { playFocus.requestFocus() } }
    val ctx = LocalContext.current

    Box(Modifier.fillMaxSize().background(K.bg)) {
        m.str("background")?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alpha = 0.45f) }
        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(listOf(K.bg, K.bg.copy(alpha = 0.85f), Color.Transparent))))
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color.Transparent, K.bg), startY = 300f)))

        val info: @Composable ColumnScope.() -> Unit = {
            IconBtn(Icons.AutoMirrored.Filled.ArrowBack, "Back", { nav.popBackStack() })
            val logo = m.str("logo")
            var logoOk by remember { mutableStateOf(true) }
            if (logo != null && logoOk) AsyncImage(logo, m.str("name"), Modifier.height(if (tv) 110.dp else 80.dp).widthIn(max = 420.dp), alignment = Alignment.CenterStart, onError = { logoOk = false })
            else Text(m.str("name") ?: "", fontSize = if (tv) 40.sp else 30.sp, fontWeight = FontWeight.Bold, color = K.text)
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                m.str("imdbRating")?.takeIf { it.isNotBlank() }?.let {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        Icon(Icons.Filled.Star, null, tint = K.star, modifier = Modifier.size(16.dp)); Text(it, color = K.text, fontWeight = FontWeight.SemiBold)
                    }
                }
                listOfNotNull(m.str("releaseInfo"), m.str("runtime")).forEach { Text(it, color = Color(0xFFD4D4DC), fontWeight = FontWeight.Medium) }
            }
            val genres = m.strs("genres").ifEmpty { m.objs("links").filter { it.str("category") == "Genres" }.mapNotNull { it.str("name") } }
            if (genres.isNotEmpty()) Text(genres.take(4).joinToString("  ·  "), color = K.muted, fontWeight = FontWeight.Medium)
            m.str("description")?.let { Text(it, color = K.text, maxLines = if (tv) 4 else 8, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 640.dp)) }
            val cast = m.strs("cast").ifEmpty { m.objs("links").filter { it.str("category") == "Cast" }.mapNotNull { it.str("name") } }.map(::unescapeHtml)
            if (cast.isNotEmpty()) Text("Cast: " + cast.take(6).joinToString(", "), color = K.muted, fontSize = 13.sp, maxLines = 2)
            Spacer(Modifier.height(6.dp))
            // TV: one row the remote scrolls through; phone: wraps, so no button is cut off at the edge.
            FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp),
                maxLines = if (tv) 1 else Int.MAX_VALUE, modifier = if (tv) Modifier.horizontalScroll(rememberScrollState()) else Modifier) {
                if (playId != null) {
                    val label = (if (series) episodeLabel(current) + " · " else "") + if (resume > 5) "Resume ${fmtTime(resume)}" else "Play"
                    KButton(label, { nav.navigate(Routes.player(type, id, playId)) }, Modifier.focusRequester(playFocus), Icons.Filled.PlayArrow, primary = true)
                    if (resume > 5) KButton("Start over", { nav.navigate(Routes.player(type, id, playId, 0.0)) }, icon = Icons.Filled.Replay)
                }
                val inLib = item != null && !item.bool("removed")
                KButton(if (inLib) "In library" else "Library", { if (inLib) Store.removeFromLibrary(id) else Store.addToLibrary(m) }, icon = if (inLib) Icons.Filled.Check else Icons.Filled.Add)
                if (!series) KButton(if (movieVideo in watched) "Watched" else "Mark watched", { Store.setWatched(m, listOf(movieVideo), movieVideo !in watched) }, icon = Icons.Filled.Done)
                val trailer = m.objs("trailerStreams").firstOrNull()?.str("ytId") ?: m.objs("trailers").firstOrNull()?.str("source")
                if (trailer != null) KButton("Trailer", { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://www.youtube.com/watch?v=$trailer"))) } }, icon = Icons.Filled.Movie)
            }
        }

        if (tv) {
            Row(Modifier.fillMaxSize().padding(start = 48.dp, top = 32.dp, end = 24.dp)) {
                Column(Modifier.weight(1f).padding(end = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp), content = info)
                if (series) Episodes(nav, m, type, id, videos, current?.int("season"), watched, state, Modifier.width(520.dp).fillMaxHeight())
            }
        } else {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp)) {
                item { Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars)); Column(verticalArrangement = Arrangement.spacedBy(12.dp), content = info) }
                if (series) item { Spacer(Modifier.height(16.dp)); Episodes(nav, m, type, id, videos, current?.int("season"), watched, state, Modifier.fillMaxWidth().heightIn(max = 4000.dp)) }
            }
        }
    }
}

@Composable
private fun Episodes(nav: NavHostController, m: J, type: String, id: String, videos: List<J>, start: Int?, watched: Set<String>, state: J?, modifier: Modifier) {
    val seasons = videos.map { it.int("season") ?: 0 }.distinct().sortedWith(compareBy({ it == 0 }, { it }))
    var season by remember(m) { mutableStateOf(start ?: seasons.first()) }
    val list = videos.filter { (it.int("season") ?: 0) == season }
    Column(modifier.clip(RoundedCornerShape(14.dp)).background(K.surface.copy(alpha = 0.92f)).padding(12.dp)) {
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(seasons) { s -> Chip(if (s == 0) "Specials" else "Season $s", s == season, { season = s }) }
        }
        Spacer(Modifier.height(10.dp))
        val rows: @Composable (J) -> Unit = { v ->
            val vid = v.str("id")!!
            val i = rememberInteraction()
            val isCur = state?.str("video_id") == vid && (state.num("timeOffset") ?: 0.0) > 0
            Row(
                Modifier.fillMaxWidth().focusRing(i, RoundedCornerShape(10.dp), 1.02f).clip(RoundedCornerShape(10.dp))
                    .clickable(interactionSource = i, indication = null) { nav.navigate(Routes.player(type, id, vid)) }.padding(6.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(150.dp).aspectRatio(16f / 9f).clip(RoundedCornerShape(8.dp)).background(K.surface2)) {
                    v.str("thumbnail")?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) }
                    if (isCur) Box(Modifier.align(Alignment.BottomStart).fillMaxWidth(((state!!.num("timeOffset") ?: 0.0) / (state.num("duration") ?: 1.0)).toFloat().coerceIn(0f, 1f)).height(4.dp).background(K.accent))
                }
                Column(Modifier.weight(1f)) {
                    Text("${v.int("episode") ?: v.int("number") ?: ""}. ${v.str("title") ?: v.str("name") ?: ""}", color = if (released(v)) K.text else K.muted, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    releasedOf(v)?.let { r -> runCatching { java.time.Instant.parse(r) }.getOrNull() }?.let {
                        Text(java.time.format.DateTimeFormatter.ofPattern("d MMM yyyy").withZone(java.time.ZoneId.systemDefault()).format(it), color = K.muted, fontSize = 12.sp)
                    }
                    v.str("overview")?.let { Text(it, color = K.muted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                }
                val seen = vid in watched
                IconBtn(if (seen) Icons.Filled.CheckCircle else Icons.Outlined.RadioButtonUnchecked, if (seen) "Watched" else "Mark watched",
                    { Store.setWatched(m, listOf(vid), !seen) }, size = 36.dp, tint = if (seen) K.text else K.muted.copy(alpha = 0.6f))
            }
        }
        if (LocalTv.current) LazyColumn(verticalArrangement = Arrangement.spacedBy(4.dp)) { items(list, key = { it.str("id")!! }) { rows(it) } }
        else Column(verticalArrangement = Arrangement.spacedBy(4.dp)) { list.forEach { rows(it) } }
    }
}
