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
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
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
import androidx.compose.animation.EnterTransition
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.animation.slideInVertically
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.*

/** Where a tile leads: IPTV channels open the live player, everything else its preview card (from the tile's place). */
fun openMeta(nav: NavHostController, m: J, from: androidx.compose.ui.geometry.Rect? = null) {
    val id = m.str("id") ?: return
    if (id.startsWith("iptv:c:")) nav.navigate(Routes.watch(id.removePrefix("iptv:c:"), "__all")) else Preview.open(m, from ?: lastTile)
}

private val KIND = mapOf("movie" to "Movies", "series" to "Series", "tv" to "Channels", "channel" to "Channels")
fun kindOf(type: String?) = KIND[type] ?: type?.replaceFirstChar { it.uppercase() }
private fun catalogName(a: Addon, c: J) = "${c.str("name") ?: c.str("id")} · ${kindOf(c.str("type"))}"
// metahub serves art in several sizes; a backdrop that fills the screen wants the large one.
private fun large(url: String?) = url?.replace("/background/medium/", "/background/large/")

@Composable
fun pagePadding(): PaddingValues = if (LocalTv.current) PaddingValues(horizontal = 40.dp, vertical = 24.dp) else PaddingValues(horizontal = 16.dp, vertical = 12.dp)

@Composable
fun posterWidth() = if (LocalTv.current) 132.dp else 112.dp

/**
 * Home. TV: the top of the screen belongs to whatever poster the remote is on — its backdrop, logo and a few facts —
 * and the rows sit underneath (Google TV / Netflix style). Phone: a featured title at the top, then the rows.
 */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
    val catalogs = remember(st.addons) {
        st.addons.flatMap { a -> a.catalogs.filter { requiredExtras(it).isEmpty() }.map { a to it } }.take(16)
    }
    var featured by remember { mutableStateOf<J?>(null) }
    val feature = { m: J -> featured = m; Ambient.art = large(m.str("background")) ?: m.str("poster") }
    val pad = pagePadding()
    val start = pad.calculateLeftPadding(androidx.compose.ui.unit.LayoutDirection.Ltr)
    val rows: LazyListScope.() -> Unit = {
        val cont = st.continueWatching
        if (cont.isNotEmpty()) item(key = "continue") {
            Column {
                SectionTitle("Continue watching", Modifier.padding(start = start))
                LazyRow(Modifier.bleed(28.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), contentPadding = PaddingValues(start = start, end = 24.dp, top = 34.dp, bottom = 38.dp)) {
                    items(cont, key = { it.str("_id")!! }) { item ->
                        val s = item.obj("state")!!
                        val dur = s.num("duration") ?: 0.0
                        PosterCard(item.str("name"), item.str("poster"), {
                            val type = item.str("type") ?: "movie"
                            val id = item.str("_id")!!
                            nav.navigate(Routes.player(type, id, s.str("video_id") ?: id))
                        }, posterWidth(), progress = if (dur > 0) ((s.num("timeOffset") ?: 0.0) / dur).toFloat() else null, onFocus = { feature(item) })
                    }
                }
            }
        }
        items(catalogs, key = { (a, c) -> a.transportUrl + c.str("type") + c.str("id") }) { (a, c) ->
            CatalogRow(nav, a, c, start, onFocus = feature, onLoaded = { if (featured == null) it.firstOrNull { m -> m.str("background") != null }?.let(feature) })
        }
        if (catalogs.isEmpty()) item { Empty("No catalogs yet", "Sign in with your Stremio account in Settings, or install addons.") }
    }
    if (tv) {
        // Console-style pivot: the row the remote is on slides up to the top of the list, and the tile it's on
        // slides to the start of its row, so focus stays in one place and the content moves around it.
        val lead = with(androidx.compose.ui.platform.LocalDensity.current) { start.toPx() }
        val pivot = remember(lead) { object : BringIntoViewSpec { override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = offset - lead } }
        Box(Modifier.fillMaxSize()) {
            Backdrop(featured, Modifier.fillMaxWidth().fillMaxHeight(0.72f).align(Alignment.TopEnd))
            Column(Modifier.fillMaxSize()) {
                FeaturedInfo(featured, Modifier.fillMaxHeight(0.4f).padding(start = start, top = 28.dp, end = 360.dp))
                CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 40.dp), content = rows)
                }
            }
        }
    } else {
        Box(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
                item(key = "hero") { PhoneHero(nav, featured) }
                rows()
            }
            // Rows scroll under the status bar: a soft band keeps the clock readable over posters.
            Box(Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars).background(Brush.verticalGradient(listOf(K.bg.copy(alpha = 0.75f), K.bg.copy(alpha = 0.35f)))))
        }
    }
}

/**
 * The featured title's backdrop. Its edges fade to transparent (not to a colour), so it melts into the room light;
 * it drifts slowly closer while it's on screen and crossfades when the title changes.
 */
@Composable
private fun Backdrop(m: J?, modifier: Modifier) {
    // A title without artwork keeps the last backdrop rather than flashing to black.
    var art by remember { mutableStateOf<String?>(null) }
    large(m?.str("background"))?.let { art = it }
    Box(modifier.graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
        drawContent()
        drawRect(Brush.horizontalGradient(0f to Color.Transparent, 0.3f to Color.Black.copy(alpha = 0.3f), 0.66f to Color.Black), blendMode = BlendMode.DstIn)
        drawRect(Brush.verticalGradient(0.4f to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn)
    }) {
        Crossfade(art, animationSpec = tween(900, easing = EaseOutStrong), label = "backdrop") { url ->
            if (url == null) return@Crossfade
            val drift = remember(url) { androidx.compose.animation.core.Animatable(1f) }
            val calm = calmMotion()
            LaunchedEffect(url) { if (!calm) drift.animateTo(1.07f, tween(24_000, easing = androidx.compose.animation.core.LinearEasing)) }
            AsyncImage(url, null, Modifier.fillMaxSize().graphicsLayer { scaleX = drift.value; scaleY = drift.value; transformOrigin = TransformOrigin(0.7f, 0.3f) },
                contentScale = ContentScale.Crop, alignment = Alignment.TopCenter)
        }
    }
}

/** Logo (or name), a line of facts and the description of the featured title. */
@Composable
private fun FeaturedInfo(m: J?, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.Bottom)) {
        if (m == null) return@Column
        // Each new title arrives in one movement: logo, facts, story, a beat apart; the old one just fades.
        AnimatedContent(m, transitionSpec = { EnterTransition.None togetherWith fadeOut(tween(160)) }, label = "featured") { x ->
            fun Modifier.beat(n: Int) = animateEnterExit(enter = fadeIn(tween(420, delayMillis = 70 * n, easing = EaseOutStrong)) +
                slideInVertically(tween(560, delayMillis = 70 * n, easing = EaseOutStrong)) { it / 5 })
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                var logoOk by remember(x.str("logo")) { mutableStateOf(true) }
                val logo = x.str("logo")
                if (logo != null && logoOk) AsyncImage(logo, x.str("name"), Modifier.beat(0).height(84.dp).widthIn(max = 380.dp), alignment = Alignment.BottomStart, contentScale = ContentScale.Fit, onError = { logoOk = false })
                else Text(x.str("name") ?: "", Modifier.beat(0), fontSize = 34.sp, fontWeight = FontWeight.Bold, color = K.text, maxLines = 2, overflow = TextOverflow.Ellipsis, letterSpacing = (-0.5).sp)
                Box(Modifier.beat(1)) { Facts(x) }
                x.str("description")?.let { Text(it, color = Color(0xFFD9D9E1), fontSize = 15.sp, lineHeight = 22.sp, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.beat(2).widthIn(max = 560.dp)) }
            }
        }
    }
}

@Composable
private fun Facts(m: J) {
    val genres = m.strs("genres").ifEmpty { m.strs("genre") }
    val facts = listOfNotNull(m.str("releaseInfo"), m.str("runtime")) + genres.take(3)
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        m.str("imdbRating")?.takeIf { it.isNotBlank() }?.let {
            Icon(Icons.Filled.Star, null, tint = K.star, modifier = Modifier.size(16.dp))
            Text(it, color = K.text, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        }
        Text(facts.joinToString("  ·  "), color = Color(0xFFD4D4DC), fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Phone: a tall featured card at the top of Home. */
@Composable
private fun PhoneHero(nav: NavHostController, m: J?) {
    if (m == null) { Box(Modifier.fillMaxWidth().height(440.dp).background(K.surface)); return }
    val type = m.str("type") ?: "movie"
    val id = m.str("id") ?: m.str("_id") ?: return
    Box(Modifier.fillMaxWidth().height(520.dp).clickable { nav.navigate(Routes.detail(type, id)) }) {
        // The art fades out at the bottom into the room light rather than into a flat colour.
        AsyncImage(large(m.str("background")) ?: m.str("poster"), null, Modifier.fillMaxSize()
            .graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }
            .drawWithContent { drawContent(); drawRect(Brush.verticalGradient(0.45f to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn) },
            contentScale = ContentScale.Crop, alignment = Alignment.TopCenter)
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to K.bg.copy(alpha = 0.55f), 0.18f to Color.Transparent, 0.55f to Color.Transparent, 0.85f to K.bg.copy(alpha = 0.45f), 1f to Color.Transparent)))
        Column(Modifier.align(Alignment.BottomStart).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            var logoOk by remember(m.str("logo")) { mutableStateOf(true) }
            val logo = m.str("logo")
            if (logo != null && logoOk) AsyncImage(logo, m.str("name"), Modifier.height(76.dp).widthIn(max = 300.dp), alignment = Alignment.BottomStart, contentScale = ContentScale.Fit, onError = { logoOk = false })
            else Text(m.str("name") ?: "", fontSize = 30.sp, fontWeight = FontWeight.Bold, color = K.text, letterSpacing = (-0.5).sp)
            Facts(m)
            m.str("description")?.let { Text(it, color = Color(0xFFD9D9E1), fontSize = 14.sp, lineHeight = 20.sp, maxLines = 3, overflow = TextOverflow.Ellipsis) }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (type == "movie") KButton("Play", { nav.navigate(Routes.player(type, id, m.obj("behaviorHints")?.str("defaultVideoId") ?: id)) }, icon = Icons.Filled.PlayArrow, primary = true)
                KButton(if (type == "movie") "More info" else "Episodes", { nav.navigate(Routes.detail(type, id)) }, icon = if (type == "movie") Icons.Filled.Info else Icons.Filled.PlayArrow, primary = type != "movie")
            }
        }
    }
}

@Composable
private fun CatalogRow(nav: NavHostController, a: Addon, c: J, start: androidx.compose.ui.unit.Dp, onFocus: (J) -> Unit, onLoaded: (List<J>) -> Unit) {
    var metas by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(a.transportUrl, c.str("id")) {
        metas = runCatching { Addons.fetch(a, "catalog", c.str("type")!!, c.str("id")!!).objs("metas") }.getOrDefault(emptyList())
        metas?.let(onLoaded)
    }
    if (metas?.isEmpty() == true) return
    // The row's start padding lives inside the LazyRow, so the first tile has room to grow when it's focused.
    Column(Modifier.padding(top = 6.dp)) {
        SectionTitle(c.str("name") ?: c.str("id") ?: "", Modifier.padding(start = start), kind = kindOf(c.str("type")))
        val list = metas
        val landscape = list?.firstOrNull()?.str("posterShape") == "landscape"
        if (list == null) Box(Modifier.padding(start = start)) { SkeletonRow(posterWidth(), landscape = landscape) }
        else LazyRow(Modifier.bleed(28.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), contentPadding = PaddingValues(start = start, end = 24.dp, top = 34.dp, bottom = 38.dp)) {
            items(list.take(30), key = { it.str("id") ?: it.hashCode().toString() }) { m ->
                PosterCard(m.str("name"), m.str("poster"), { openMeta(nav, m) }, posterWidth(), landscape = m.str("posterShape") == "landscape", onFocus = { onFocus(m) },
                    onRest = { Preview.prefetch(Store.s.addons, m) })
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
            // A remote's Down / Up leave the field (the text field keeps them otherwise: no way to reach the results on TV).
            val fm = androidx.compose.ui.platform.LocalFocusManager.current
            OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth().onPreviewKeyEvent { e ->
                val dir = when (e.key) { Key.DirectionDown -> androidx.compose.ui.focus.FocusDirection.Down; Key.DirectionUp -> androidx.compose.ui.focus.FocusDirection.Up; else -> null }
                if (dir != null && e.type == KeyEventType.KeyDown) fm.moveFocus(dir) else false
            }, placeholder = { Text("Search movies, series, channels…") }, singleLine = true,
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
                    Text(if (aired) "Out ${day.format(java.util.Date(e.at))}" else "Coming ${day.format(java.util.Date(e.at))}", color = if (aired) K.text else K.muted, fontSize = 12.sp)
                }
            }
        }
    }
}
