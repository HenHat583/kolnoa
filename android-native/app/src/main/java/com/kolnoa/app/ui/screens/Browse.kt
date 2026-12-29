package com.kolnoa.app.ui.screens

import coil3.toBitmap
import coil3.request.SuccessResult
import coil3.request.ImageRequest
import coil3.imageLoader
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.roundToInt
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
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.VideoLibrary
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Star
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
import androidx.compose.animation.ExitTransition
import androidx.compose.foundation.gestures.BringIntoViewSpec
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.animation.slideInVertically
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.CompositingStrategy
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
fun large(url: String?) = url?.replace("/background/medium/", "/background/large/")
/** A title's own art or, for a library item saved with a poster only, the art its IMDb id has at metahub. */
private fun artOf(m: J, kind: String) = m.str(kind) ?: (m.str("id") ?: m.str("_id"))?.takeIf { Regex("tt\\d+").matches(it) }?.let { "https://images.metahub.space/$kind/medium/$it/img" }
fun backdropOf(m: J) = artOf(m, "background")
fun fmtLeft(sec: Double): String { val m = (sec / 60).roundToInt().coerceAtLeast(1); return if (m >= 60) "${m / 60} h ${if (m % 60 > 0) "${m % 60} min " else ""}left" else "$m min left" }

@Composable
fun pagePadding(): PaddingValues = if (LocalTv.current) PaddingValues(start = 16.dp, end = 40.dp, top = 24.dp, bottom = 32.dp) else PaddingValues(horizontal = 20.dp, vertical = 12.dp)

@Composable
fun posterWidth() = if (LocalTv.current) 132.dp else 128.dp

/** Console-style: what the remote is on stays in one place and the content slides under it. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun pivot(lead: androidx.compose.ui.unit.Dp): BringIntoViewSpec {
    val px = with(LocalDensity.current) { lead.toPx() }
    return remember(px) { object : BringIntoViewSpec { override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = offset - px } }
}

/** A row of tiles, from the page's edge out past the other one. Its start padding is inside it, so the first tile has room to grow. */
@OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
fun Shelf(start: androidx.compose.ui.unit.Dp, state: LazyListState = rememberLazyListState(), content: LazyListScope.() -> Unit) {
    val spec = if (LocalTv.current) pivot(start) else LocalBringIntoViewSpec.current
    CompositionLocalProvider(LocalBringIntoViewSpec provides spec) {
        LazyRow(Modifier.bleed(28.dp), state, horizontalArrangement = Arrangement.spacedBy(16.dp), contentPadding = PaddingValues(start = start, end = 40.dp, top = 34.dp, bottom = 34.dp), content = content)
    }
}

/**
 * Home. TV: the top of the screen belongs to whatever tile the remote is on (its backdrop, logo and a few facts)
 * and the rows sit underneath. Phone: a featured title at the top, then the rows.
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
    val feature = { m: J -> featured = m; Ambient.art = backdropOf(m) ?: m.str("poster") }
    val place = rememberPlace()
    val start = pagePadding().calculateLeftPadding(LayoutDirection.Ltr)
    val cont = st.continueWatching
    val rows: LazyListScope.() -> Unit = {
        if (cont.isNotEmpty()) item(key = "continue") {
            Column {
                SectionTitle("Continue watching", Modifier.padding(start = start))
                Shelf(start) {
                    items(cont, key = { it.str("_id")!! }) { item ->
                        val s = item.obj("state")!!
                        val dur = s.num("duration") ?: 0.0
                        val at = s.num("timeOffset") ?: 0.0
                        val id = item.str("_id")!!
                        val video = s.str("video_id") ?: id
                        WarmShown(item.str("type"), id, video)
                        val ep = Regex(":(\\d+):(\\d+)$").find(video)?.let { "S${it.groupValues[1]} E${it.groupValues[2]}" }
                        // Its details (cached by Addons) bring the logo, the facts and the story for the top of the screen.
                        var full by remember(id) { mutableStateOf(item) }
                        LaunchedEffect(id, st.addons) { runCatching { Addons.meta(st.addons, item.str("type") ?: "movie", id) }.getOrNull()?.let { full = it; if (featured?.str("_id") == id) feature(it) } }
                        WatchingCard(item.str("name") ?: "", ep, backdropOf(full), item.str("poster"), artOf(full, "logo"), if (dur > 0) (at / dur).toFloat() else null, if (dur > at && at > 0) fmtLeft(dur - at) else null,
                            { nav.navigate(Routes.player(item.str("type") ?: "movie", id, video)) }, if (tv) 240.dp else 264.dp, place.tile("c/$id")) { feature(full); place.on("c/$id") }
                    }
                }
            }
        }
        items(catalogs, key = { (a, c) -> a.transportUrl + c.str("type") + c.str("id") }) { (a, c) ->
            CatalogRow(nav, a, c, start, place, onFocus = feature, onLoaded = { if (featured == null) it.firstOrNull { m -> m.str("background") != null }?.let(feature) })
        }
        if (catalogs.isEmpty()) item { Empty("No catalogs yet", "Sign in with your Stremio account in Settings, or install addons.") }
    }
    if (tv) {
        // The row the remote is on slides up under the featured title, its own name still showing above it.
        val spec = pivot(46.dp)
        Box(Modifier.fillMaxSize()) {
            Backdrop(featured, Modifier.fillMaxWidth(0.94f).fillMaxHeight(0.8f).align(Alignment.TopEnd))
            Column(Modifier.fillMaxSize()) {
                FeaturedInfo(featured, Modifier.fillMaxHeight(0.45f).padding(start = start, top = 28.dp, bottom = 14.dp).width(440.dp))
                CompositionLocalProvider(LocalBringIntoViewSpec provides spec) {
                    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 120.dp), content = rows)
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
        }
    }
}

/** The featured title's backdrop. Its edges fade to transparent (not to a colour), so it melts into the room light. */
@Composable
fun Backdrop(m: J?, modifier: Modifier) {
    // The last picture stays until the next one is here (or for good, when a title has none), then dissolves into it.
    val ctx = LocalContext.current
    var art by remember { mutableStateOf<ImageBitmap?>(null) }
    val now = m?.let { large(backdropOf(it)) }
    LaunchedEffect(now) {
        if (now == null) return@LaunchedEffect
        if (art != null) delay(140) // moving along a row changes the title several times a second: wait for the remote to stop
        val screen = ctx.resources.displayMetrics
        val req = ImageRequest.Builder(ctx).data(now).size(screen.widthPixels, screen.heightPixels).build()
        (ctx.imageLoader.execute(req) as? SuccessResult)?.let { art = it.image.toBitmap().asImageBitmap() }
    }
    Box(modifier.graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }.drawWithContent {
        drawContent()
        drawRect(Brush.horizontalGradient(0f to Color.Transparent, 0.28f to Color.Black.copy(alpha = 0.16f), 0.66f to Color.Black), blendMode = BlendMode.DstIn)
        drawRect(Brush.verticalGradient(0.42f to Color.Black, 1f to Color.Transparent), blendMode = BlendMode.DstIn)
    }) {
        AnimatedContent(art, transitionSpec = { (fadeIn(tween(600, easing = EaseOutStrong)) togetherWith ExitTransition.KeepUntilTransitionsFinished) using null }, label = "backdrop") { b ->
            if (b != null) Image(b, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alignment = Alignment.TopCenter)
        }
    }
}

/** A title's logo; its name in type when it has none. */
@Composable
fun TitleLogo(m: J, height: androidx.compose.ui.unit.Dp, modifier: Modifier = Modifier, size: Int = 34) {
    val logo = artOf(m, "logo")
    var ok by remember(logo) { mutableStateOf(logo != null) }
    if (ok) LogoImage(logo, m.str("name"), modifier.height(height).widthIn(max = height * 4), Alignment.BottomStart) { ok = false }
    else Text(m.str("name") ?: "", modifier, fontSize = size.sp, lineHeight = (size * 1.08f).sp, fontWeight = FontWeight.Bold, color = K.text, maxLines = 2, overflow = TextOverflow.Ellipsis, letterSpacing = (-0.8).sp)
}

/** Logo (or name), a line of facts and the description of the featured title. */
@Composable
private fun FeaturedInfo(m: J?, modifier: Modifier) {
    Box(modifier, contentAlignment = Alignment.BottomStart) {
        if (m == null) return@Box
        // Each new title arrives in one movement: logo, facts, story, a beat apart; the old one just fades.
        AnimatedContent(m, contentKey = { it.str("id") ?: it.str("_id") }, contentAlignment = Alignment.BottomStart, transitionSpec = { (EnterTransition.None togetherWith fadeOut(tween(110))) using null }, label = "featured") { x ->
            fun Modifier.beat(n: Int) = animateEnterExit(enter = fadeIn(tween(300, delayMillis = 60 + 45 * n)) + slideInVertically(Motion.slow()) { 10 + 6 * n }, exit = ExitTransition.None)
            Column(verticalArrangement = Arrangement.spacedBy(11.dp)) {
                TitleLogo(x, 76.dp, Modifier.beat(0))
                Box(Modifier.beat(1)) { Facts(x) }
                x.str("description")?.let { Text(it, color = K.soft, fontSize = 14.sp, lineHeight = 20.sp, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.beat(2)) }
            }
        }
    }
}

/** Rating, year, length and genres on one line. */
@Composable
fun Facts(m: J, genres: Int = 3) {
    val all = m.strs("genres").ifEmpty { m.strs("genre") }.ifEmpty { m.objs("links").filter { it.str("category") == "Genres" }.mapNotNull { it.str("name") } }
    val facts = listOfNotNull(m.str("releaseInfo")?.trimEnd('–', '-'), m.str("runtime"), all.take(genres).joinToString(", ").ifBlank { null })
    Row(horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
        m.str("imdbRating")?.takeIf { it.isNotBlank() }?.let {
            Icon(Icons.Rounded.Star, null, tint = K.star, modifier = Modifier.size(17.dp))
            Text(it, Modifier.padding(end = 9.dp), color = K.text, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
        }
        Text(facts.joinToString("   ·   "), color = K.soft, fontSize = 14.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** Phone: the featured title fills the top of Home. */
@Composable
private fun PhoneHero(nav: NavHostController, m: J?) {
    Box(Modifier.fillMaxWidth().height(480.dp)) {
        if (m != null) {
            val type = m.str("type") ?: "movie"
            val id = m.str("id") ?: m.str("_id")!!
            // The art fades out at the bottom into the room light rather than into a flat colour.
            FadeImage(large(backdropOf(m)) ?: m.str("poster"), null, Modifier.fillMaxSize().clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) { nav.navigate(Routes.detail(type, id)) }
                .melt(0.45f), Alignment.TopCenter)
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to K.bg.copy(alpha = 0.5f), 0.2f to Color.Transparent, 0.5f to Color.Transparent, 0.85f to K.bg.copy(alpha = 0.5f), 1f to Color.Transparent)))
            Column(Modifier.align(Alignment.BottomStart).padding(horizontal = 20.dp, vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                TitleLogo(m, 78.dp, size = 32)
                Facts(m, 2)
                m.str("description")?.let { Text(it, color = K.soft, fontSize = 14.sp, lineHeight = 20.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (type == "movie") KButton("Play", { nav.navigate(Routes.player(type, id, m.obj("behaviorHints")?.str("defaultVideoId") ?: id)) }, icon = Icons.Rounded.PlayArrow, primary = true)
                    KButton(if (type == "movie") "More info" else "Episodes", { nav.navigate(Routes.detail(type, id)) }, icon = if (type == "movie") Icons.Outlined.Info else Icons.Rounded.PlayArrow, primary = type != "movie")
                }
            }
        }
        IconBtn(Icons.Rounded.VideoLibrary, "Library", { nav.navigate("library") }, Modifier.align(Alignment.TopEnd).windowInsetsPadding(WindowInsets.statusBars).padding(horizontal = 10.dp, vertical = 4.dp))
    }
}

@Composable
private fun CatalogRow(nav: NavHostController, a: Addon, c: J, start: androidx.compose.ui.unit.Dp, place: Place, onFocus: (J) -> Unit, onLoaded: (List<J>) -> Unit) {
    var metas by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(a.transportUrl, c.str("id")) {
        metas = runCatching { Addons.fetch(a, "catalog", c.str("type")!!, c.str("id")!!).objs("metas") }.getOrDefault(emptyList())
        metas?.let(onLoaded)
    }
    if (metas?.isEmpty() == true) return
    val row = "${a.transportUrl}/${c.str("type")}/${c.str("id")}/"
    Column(Modifier.padding(top = 6.dp)) {
        SectionTitle(c.str("name") ?: c.str("id") ?: "", Modifier.padding(start = start), kind = kindOf(c.str("type")))
        val list = metas
        val landscape = list?.firstOrNull()?.str("posterShape") == "landscape"
        if (list == null) Box(Modifier.padding(start = start)) { SkeletonRow(posterWidth(), landscape = landscape) }
        else Shelf(start) {
            items(list.take(30), key = { it.str("id") ?: it.hashCode().toString() }) { m ->
                WarmShown(m.str("type"), m.str("id"))
                PosterCard(m.str("name"), m.str("poster"), { openMeta(nav, m) }, posterWidth(), landscape = m.str("posterShape") == "landscape", modifier = place.tile(row + m.str("id")),
                    onFocus = { onFocus(m); place.on(row + m.str("id")) }, onRest = { Preview.prefetch(Store.s.addons, m) })
            }
        }
    }
}

@Composable
private fun MetaGrid(nav: NavHostController, metas: List<J>, onEnd: (() -> Unit)? = null, header: @Composable () -> Unit = {}) {
    val grid = rememberLazyGridState()
    val place = rememberPlace()
    LazyVerticalGrid(GridCells.Adaptive(if (LocalTv.current) 124.dp else 100.dp), Modifier.fillMaxSize(), state = grid, contentPadding = pagePadding(),
        horizontalArrangement = Arrangement.spacedBy(16.dp), verticalArrangement = Arrangement.spacedBy(20.dp)) {
        item(span = { androidx.compose.foundation.lazy.grid.GridItemSpan(maxLineSpan) }) { header() }
        items(metas, key = { it.str("id") ?: it.hashCode().toString() }) { m ->
            val id = m.str("id") ?: ""
            BoxWithConstraints { PosterCard(m.str("name"), m.str("poster"), { openMeta(nav, m) }, maxWidth, modifier = place.tile(id), onFocus = { Ambient.art = m.str("poster"); place.on(id) }) }
        }
    }
    if (onEnd != null) {
        val end by remember { derivedStateOf { grid.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0 } }
        LaunchedEffect(end, metas.size) { if (metas.isNotEmpty() && end >= metas.size - 6) onEnd() }
    }
}

/** A row of filters. */
@Composable
fun Chips(content: LazyListScope.() -> Unit) = LazyRow(horizontalArrangement = Arrangement.spacedBy(4.dp), contentPadding = PaddingValues(vertical = 4.dp), content = content)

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
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            PageTitle("Discover", Modifier.padding(bottom = 8.dp))
            Chips { items(types) { t -> Chip(t.replaceFirstChar { it.uppercase() }, t == type, { type = t }) } }
            Chips { items(ofType) { p -> Chip(p.second.str("name") ?: p.second.str("id")!!, p == cat, { cat = p }) } }
            if (genres.isNotEmpty()) Chips {
                if (cat?.second?.let { "genre" in requiredExtras(it) } != true) item { Chip("All", genre == null, { genre = null }) }
                items(genres) { g -> Chip(g, g == genre, { genre = g }) }
            }
            if (loading && metas.isEmpty()) Box(Modifier.padding(top = 12.dp)) { SkeletonRow(posterWidth()) }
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
    val start = pad.calculateLeftPadding(LayoutDirection.Ltr)
    val place = rememberPlace()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = pad.calculateTopPadding(), bottom = 24.dp)) {
        item {
            Column(Modifier.padding(start = start, end = pad.calculateRightPadding(LayoutDirection.Ltr), bottom = 10.dp)) {
                Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
                PageTitle("Search", Modifier.padding(bottom = 14.dp))
                // A remote's Down / Up leave the field (the text field keeps them otherwise: no way to reach the results on TV).
                val fm = androidx.compose.ui.platform.LocalFocusManager.current
                OutlinedTextField(q, { q = it }, Modifier.fillMaxWidth().onPreviewKeyEvent { e ->
                    val dir = when (e.key) { Key.DirectionDown -> androidx.compose.ui.focus.FocusDirection.Down; Key.DirectionUp -> androidx.compose.ui.focus.FocusDirection.Up; else -> null }
                    if (dir != null && e.type == KeyEventType.KeyDown) fm.moveFocus(dir) else false
                }, placeholder = { Text("Search movies, series, channels…") }, singleLine = true, shape = RoundedCornerShape(50), leadingIcon = { Icon(Icons.Rounded.Search, null) },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search), keyboardActions = KeyboardActions(onSearch = {}))
            }
            if (busy && results.isEmpty()) Box(Modifier.padding(start = start, top = 8.dp)) { SkeletonRow(posterWidth()) }
        }
        items(results, key = { it.first }) { (title, metas) ->
            Column {
                SectionTitle(title.substringBeforeLast(" · "), Modifier.padding(start = start), title.substringAfterLast(" · "))
                Shelf(start) {
                    items(metas, key = { it.str("id") ?: it.hashCode().toString() }) { m ->
                        val at = title + m.str("id")
                        PosterCard(m.str("name"), m.str("poster"), { openMeta(nav, m) }, posterWidth(), modifier = place.tile(at), onFocus = { Ambient.art = m.str("poster"); place.on(at) })
                    }
                }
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
            PageTitle("Library", Modifier.padding(bottom = 10.dp))
            EpisodeCalendar(nav)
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
    SectionTitle("New and upcoming episodes")
    LazyRow(Modifier.padding(bottom = 14.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), contentPadding = PaddingValues(8.dp)) {
        items(eps, key = { it.seriesId + (it.video.str("id") ?: "") }) { e ->
            val aired = e.at <= now
            val i = rememberInteraction()
            Row(
                Modifier.width(300.dp).comesBack(i).focusRing(i, RoundedCornerShape(12.dp), 1.02f).clip(RoundedCornerShape(12.dp)).background(K.surface)
                    .clickable(interactionSource = i, indication = null) { nav.navigate(Routes.detail("series", e.seriesId, e.video.str("id"))) }.padding(8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.width(54.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(6.dp)).background(K.surface2)) { e.poster?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } }
                Column(Modifier.weight(1f)) {
                    Text(e.series, color = K.text, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text("${episodeLabel(e.video)} ${e.video.str("title") ?: e.video.str("name") ?: ""}", color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(if (aired) "Out ${day.format(java.util.Date(e.at))}" else "Coming ${day.format(java.util.Date(e.at))}", color = if (aired) K.text else K.muted, fontSize = 12.sp)
                }
            }
        }
    }
}
