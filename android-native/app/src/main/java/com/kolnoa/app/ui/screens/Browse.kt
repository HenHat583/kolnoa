package com.kolnoa.app.ui.screens

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.delay
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage

/** Where a tile leads: IPTV channels open the live player, everything else its detail page. */
fun openMeta(nav: NavHostController, m: J) {
    val id = m.str("id") ?: return
    val type = m.str("type") ?: "movie"
    if (id.startsWith("iptv:c:")) nav.navigate(Routes.watch(id.removePrefix("iptv:c:"), "__all")) else nav.navigate(Routes.detail(type, id))
}

private fun catalogName(a: Addon, c: J) = "${c.str("name") ?: c.str("id")} · ${(c.str("type") ?: "").replaceFirstChar { it.uppercase() }}"

@Composable
fun pagePadding(): PaddingValues = if (LocalTv.current) PaddingValues(horizontal = 40.dp, vertical = 24.dp) else PaddingValues(horizontal = 16.dp, vertical = 12.dp)

@Composable
fun posterWidth() = if (LocalTv.current) 150.dp else 112.dp

@Composable
fun HomeScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val catalogs = remember(st.addons) {
        st.addons.flatMap { a -> a.catalogs.filter { requiredExtras(it).isEmpty() }.map { a to it } }.take(16)
    }
    val pad = pagePadding()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item { Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars)) }
        val cont = st.continueWatching
        if (cont.isNotEmpty()) item {
            Column(Modifier.padding(start = pad.calculateLeftPadding(androidx.compose.ui.unit.LayoutDirection.Ltr))) {
                SectionTitle("Continue watching")
                LazyRow(horizontalArrangement = Arrangement.spacedBy(14.dp), contentPadding = PaddingValues(end = 24.dp, top = 6.dp, bottom = 6.dp)) {
                    items(cont, key = { it.str("_id")!! }) { item ->
                        val s = item.obj("state")!!
                        val dur = s.num("duration") ?: 0.0
                        PosterCard(item.str("name"), item.str("poster"), {
                            val type = item.str("type") ?: "movie"
                            val id = item.str("_id")!!
                            nav.navigate(Routes.player(type, id, s.str("video_id") ?: id))
                        }, posterWidth(), progress = if (dur > 0) ((s.num("timeOffset") ?: 0.0) / dur).toFloat() else null)
                    }
                }
            }
        }
        items(catalogs, key = { (a, c) -> a.transportUrl + c.str("type") + c.str("id") }) { (a, c) ->
            CatalogRow(nav, a, c, catalogName(a, c), pad)
        }
        if (catalogs.isEmpty()) item { Empty("No catalogs yet", "Sign in with your Stremio account in Settings, or install addons.") }
    }
}

@Composable
private fun CatalogRow(nav: NavHostController, a: Addon, c: J, title: String, pad: PaddingValues) {
    var metas by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(a.transportUrl, c.str("id")) {
        metas = runCatching { Addons.fetch(a, "catalog", c.str("type")!!, c.str("id")!!).objs("metas") }.getOrDefault(emptyList())
    }
    if (metas?.isEmpty() == true) return
    Column(Modifier.padding(start = pad.calculateLeftPadding(androidx.compose.ui.unit.LayoutDirection.Ltr), top = 8.dp)) {
        SectionTitle(title)
        val list = metas
        if (list == null) Loading() else LazyRow(horizontalArrangement = Arrangement.spacedBy(14.dp), contentPadding = PaddingValues(end = 24.dp, top = 6.dp, bottom = 6.dp)) {
            items(list.take(30), key = { it.str("id") ?: it.hashCode().toString() }) { m ->
                PosterCard(m.str("name"), m.str("poster"), { openMeta(nav, m) }, posterWidth(), landscape = m.str("posterShape") == "landscape")
            }
        }
    }
}

@Composable
private fun MetaGrid(nav: NavHostController, metas: List<J>, onEnd: (() -> Unit)? = null, header: @Composable () -> Unit = {}) {
    val grid = rememberLazyGridState()
    val w = posterWidth()
    LazyVerticalGrid(GridCells.Adaptive(w + 8.dp), Modifier.fillMaxSize(), state = grid, contentPadding = pagePadding(),
        horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
        item(span = { androidx.compose.foundation.lazy.grid.GridItemSpan(maxLineSpan) }) { header() }
        items(metas, key = { it.str("id") ?: it.hashCode().toString() }) { m -> PosterCard(m.str("name"), m.str("poster"), { openMeta(nav, m) }, w) }
    }
    if (onEnd != null) {
        val end by remember { derivedStateOf { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 } }
        LaunchedEffect(end, metas.size) { if (metas.isNotEmpty() && end >= metas.size - 6) onEnd() }
    }
}

@Composable
fun DiscoverScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val catalogs = remember(st.addons) { st.addons.flatMap { a -> a.catalogs.filter { (requiredExtras(it) - "genre").isEmpty() }.map { a to it } } }
    val types = remember(catalogs) { catalogs.mapNotNull { it.second.str("type") }.distinct() }
    var type by remember(types) { mutableStateOf(types.firstOrNull()) }
    val ofType = catalogs.filter { it.second.str("type") == type }
    var cat by remember(type) { mutableStateOf(ofType.firstOrNull()) }
    val genres = cat?.second?.let { c -> extrasOf(c).firstOrNull { it.str("name") == "genre" }?.strs("options") } ?: emptyList()
    var genre by remember(cat) { mutableStateOf(if (cat?.second?.let { "genre" in requiredExtras(it) } == true) genres.firstOrNull() else null) }
    var metas by remember(cat, genre) { mutableStateOf(listOf<J>()) }
    var more by remember(cat, genre) { mutableStateOf(true) }
    var loading by remember { mutableStateOf(false) }
    suspend fun page() {
        val (a, c) = cat ?: return
        if (loading || !more) return
        loading = true
        val extra = buildMap { genre?.let { put("genre", it) }; if (metas.isNotEmpty()) put("skip", metas.size.toString()) }
        val got = runCatching { Addons.fetch(a, "catalog", c.str("type")!!, c.str("id")!!, extra).objs("metas") }.getOrDefault(emptyList())
        val seen = metas.mapNotNull { it.str("id") }.toSet()
        val add = got.filter { it.str("id") !in seen }
        metas = metas + add
        more = add.isNotEmpty() && extrasOf(c).any { it.str("name") == "skip" }
        loading = false
    }
    LaunchedEffect(cat, genre) { page() }
    var trigger by remember { mutableIntStateOf(0) }
    LaunchedEffect(trigger) { if (trigger > 0) page() }

    MetaGrid(nav, metas, onEnd = { trigger++ }) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(types) { t -> Chip(t.replaceFirstChar { it.uppercase() }, t == type, { type = t }) } }
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) { items(ofType) { p -> Chip(p.second.str("name") ?: p.second.str("id")!!, p == cat, { cat = p }) } }
            if (genres.isNotEmpty()) LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (cat?.second?.let { "genre" in requiredExtras(it) } != true) item { Chip("All", genre == null, { genre = null }) }
                items(genres) { g -> Chip(g, g == genre, { genre = g }) }
            }
            if (loading && metas.isEmpty()) Loading()
        }
    }
}

@Composable
fun SearchScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    var q by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<Pair<String, List<J>>>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }
    LaunchedEffect(q) {
        if (q.trim().length < 2) { results = emptyList(); return@LaunchedEffect }
        delay(450)
        busy = true
        val cats = st.addons.flatMap { a -> a.catalogs.filter { c -> extrasOf(c).any { it.str("name") == "search" } && (requiredExtras(c) - "search").isEmpty() }.map { a to it } }
        val out = mutableListOf<Pair<String, List<J>>>()
        for ((a, c) in cats) {
            val m = runCatching { Addons.fetch(a, "catalog", c.str("type")!!, c.str("id")!!, mapOf("search" to q.trim())).objs("metas") }.getOrDefault(emptyList())
            if (m.isNotEmpty()) { out += catalogName(a, c) to m; results = out.toList() }
        }
        busy = false
    }
    val pad = pagePadding()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = pad) {
        item {
            Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth(), placeholder = { Text("Search movies, series, channels…") }, singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = {}))
            if (busy && results.isEmpty()) Loading()
        }
        items(results, key = { it.first }) { (title, metas) ->
            SectionTitle(title)
            LazyRow(horizontalArrangement = Arrangement.spacedBy(14.dp), contentPadding = PaddingValues(vertical = 6.dp)) {
                items(metas, key = { it.str("id") ?: it.hashCode().toString() }) { m -> PosterCard(m.str("name"), m.str("poster"), { openMeta(nav, m) }, posterWidth()) }
            }
        }
    }
}

@Composable
fun LibraryScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val items = st.library.values.filter { !it.bool("removed") }.sortedByDescending { it.str("_mtime") ?: "" }
        .map { jsonOf("id" to it.str("_id"), "type" to it.str("type"), "name" to it.str("name"), "poster" to it.str("poster")) }
    MetaGrid(nav, items) {
        Column {
            Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            EpisodeCalendar(nav)
            SectionTitle("Library")
            if (items.isEmpty()) Empty("Your library is empty", "Add movies and series from their detail page.")
        }
    }
}

private class Ep(val seriesId: String, val series: String, val poster: String?, val video: J, val at: Long)

/** New and upcoming episodes of the series in the library: the last week and the next month (the desktop calendar). */
@Composable
private fun EpisodeCalendar(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val series = remember(st.library) { st.library.values.filter { !it.bool("removed") && it.str("type") == "series" }.mapNotNull { it.str("_id") }.sorted() }
    var eps by remember { mutableStateOf<List<Ep>>(emptyList()) }
    LaunchedEffect(series, st.addons) {
        val now = System.currentTimeMillis()
        val out = java.util.Collections.synchronizedList(mutableListOf<Ep>())
        kotlinx.coroutines.coroutineScope {
            series.take(60).chunked(4).forEach { batch ->
                batch.map { id ->
                    async {
                        val m = runCatching { Addons.meta(st.addons, "series", id) }.getOrNull() ?: return@async
                        for (v in m.objs("videos")) {
                            val at = releasedOf(v)?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() } ?: continue
                            if (at in (now - 7 * 86_400_000L)..(now + 30 * 86_400_000L)) out += Ep(id, m.str("name") ?: "", m.str("poster"), v, at)
                        }
                    }
                }.awaitAll()
            }
        }
        eps = out.sortedBy { it.at }
    }
    if (eps.isEmpty()) return
    val day = remember { java.text.SimpleDateFormat("EEE d MMM", java.util.Locale.getDefault()) }
    val now = System.currentTimeMillis()
    SectionTitle("New & upcoming episodes")
    LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp), contentPadding = PaddingValues(vertical = 6.dp)) {
        items(eps, key = { it.seriesId + (it.video.str("id") ?: "") }) { e ->
            val aired = e.at <= now
            val i = rememberInteraction()
            Row(
                Modifier.width(300.dp).focusRing(i, RoundedCornerShape(12.dp), 1.03f).clip(RoundedCornerShape(12.dp)).background(K.surface)
                    .clickable(interactionSource = i, indication = null) { nav.navigate(Routes.detail("series", e.seriesId, e.video.str("id"))) }.padding(8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(54.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(6.dp)).background(K.surface2)) { e.poster?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } }
                Column(Modifier.weight(1f)) {
                    Text(e.series, color = K.text, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${episodeLabel(e.video)} ${e.video.str("title") ?: e.video.str("name") ?: ""}", color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(if (aired) "Out ${day.format(java.util.Date(e.at))}" else "Coming ${day.format(java.util.Date(e.at))}", color = if (aired) K.accent2 else K.muted, fontSize = 12.sp)
                }
            }
        }
    }
}
