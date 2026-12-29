package com.kolnoa.app.ui.screens

import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.*
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay

/** BobTV's accent (its logo's "TV", the menu's light, NEW EP). */
val Accent = Color(0xFF8B7CFF)

/** Home's filters, BobTV's: All / Series / Movies and a fourth picked in Settings (Anime or Family). */
object Cats {
    fun fourth(settings: J) = if (settings.str("tab4") == "family") "family" else "anime"
    fun ids(settings: J) = listOf("all", "series", "movies", fourth(settings))
    fun label(c: String) = when (c) { "all" -> "All"; "series" -> "Series"; "movies" -> "Movies"; "family" -> "Family"; else -> "Anime" }
    fun topLabel(c: String) = when (c) {
        "movies" -> "Top 10 movies this week"; "series" -> "Top 10 series this week"; "anime" -> "Top 10 anime this week"
        "family" -> "Top 10 for the family this week"; else -> "Top 10 this week"
    }
    fun heroTag(c: String, rank: Int) = "#$rank " + when (c) { "movies" -> "MOVIE"; "series" -> "SERIES"; "anime" -> "ANIME"; "family" -> "FAMILY"; else -> "TRENDING" }
}

/** One of Home's rows: an addon's catalog, with the extra it is asked with (the Family filter's genre). */
class HRow(val a: Addon, val c: J, val extra: Map<String, String> = emptyMap()) {
    val type get() = c.str("type") ?: ""
    val key get() = "${a.transportUrl}/$type/${c.str("id")}/$extra"
    val title: String get() {
        val name = c.str("name")?.takeIf { it.isNotBlank() && it != "null" } ?: a.name
        val kind = when (type) { "movie" -> "movies"; "series" -> "series"; else -> null }
        return name + (if (kind != null && !name.contains(kind, true)) " $kind" else "") + (extra["genre"]?.let { " · $it" } ?: "")
    }
    suspend fun metas() = Addons.fetch(a, "catalog", type, c.str("id")!!, extra).objs("metas")
}

private fun isAnimeCat(a: Addon, c: J) = listOf(a.name, c.str("id"), c.str("name")).any { it?.contains("anime", true) == true }
private fun hasGenre(c: J, g: String) = extrasOf(c).firstOrNull { it.str("name") == "genre" }?.strs("options")?.contains(g) == true
private val VIDEO = setOf("movie", "series")

fun homeRows(addons: List<Addon>, cat: String): List<HRow> {
    val plain = addons.flatMap { a -> a.catalogs.filter { requiredExtras(it).isEmpty() }.map { a to it } }
    val anime = { p: Pair<Addon, J> -> isAnimeCat(p.first, p.second) }
    return when (cat) {
        "series" -> plain.filter { it.second.str("type") == "series" && !anime(it) }.map { HRow(it.first, it.second) }
        "movies" -> plain.filter { it.second.str("type") == "movie" && !anime(it) }.map { HRow(it.first, it.second) }
        "anime" -> plain.filter(anime).map { HRow(it.first, it.second) }
        "family" -> listOf("Family", "Animation").flatMap { g -> plain.filter { it.second.str("type") in VIDEO && hasGenre(it.second, g) }.map { HRow(it.first, it.second, mapOf("genre" to g)) } }
        else -> plain.map { HRow(it.first, it.second) }
    }.take(16)
}

/** Where a filter's Top 10 and banner come from: its most popular lists, taking turns (Cinemeta's Popular when there). */
fun topRows(rows: List<HRow>, cat: String): List<HRow> {
    val v = rows.filter { it.type in VIDEO }
    fun best(t: String) = v.filter { it.type == t }.let { l -> l.firstOrNull { it.c.str("id") == "top" } ?: l.firstOrNull() }
    return if (cat == "anime" || cat == "family") v.take(2) else listOfNotNull(best("movie"), best("series"))
}

private suspend fun loadTop(tops: List<HRow>): List<J> = coroutineScope {
    val lists = tops.map { r -> async { runCatching { r.metas() }.getOrDefault(emptyList()) } }.awaitAll()
    val seen = HashSet<String>()
    val out = ArrayList<J>()
    for (i in 0 until (lists.maxOfOrNull { it.size } ?: 0)) for (l in lists) l.getOrNull(i)?.let { m -> if (m.str("poster") != null && seen.add(m.str("id") ?: "")) out += m }
    out
}

/** metahub's large poster for an IMDb title (the banner fills the screen), else the title's own. */
fun posterLarge(m: J): String? = (m.str("id") ?: m.str("_id"))?.takeIf { Regex("tt\\d+").matches(it) }?.let { "https://images.metahub.space/poster/large/$it/img" } ?: m.str("poster")

fun genresOf(m: J) = m.strs("genres").ifEmpty { m.strs("genre") }.ifEmpty { m.objs("links").filter { it.str("category") == "Genres" }.mapNotNull { it.str("name") } }
private fun yearOf(m: J) = (m.str("releaseInfo") ?: m.str("year"))?.take(4)

/** "NEW EP": a series with an episode out in the last two days (BobTV's Fresh). */
@Composable
private fun newEpisode(m: J): Boolean {
    if (m.str("type") != "series") return false
    val id = m.str("id") ?: return false
    var yes by remember(id) { mutableStateOf(false) }
    LaunchedEffect(id) {
        val meta = runCatching { Addons.meta(Store.s.addons, "series", id) }.getOrNull() ?: return@LaunchedEffect
        val now = System.currentTimeMillis()
        yes = meta.objs("videos").any { v -> releasedOf(v)?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() }?.let { it in (now - 2 * 86_400_000L)..now } == true }
    }
    return yes
}

fun inMyList(st: AppState, id: String?) = id != null && st.library[id]?.let { !it.bool("removed") && !it.bool("temp") } == true
fun toggleMyList(m: J) { val id = m.str("id") ?: m.str("_id") ?: return; if (inMyList(Store.s, id)) Store.removeFromLibrary(id) else Store.addToLibrary(m) }

/** The title's Play: a movie plays, a series goes on where it was left (or opens its episodes). */
fun playMeta(nav: NavHostController, m: J) {
    val type = m.str("type") ?: "movie"
    val id = m.str("id") ?: m.str("_id") ?: return
    val at = Store.s.library[id]?.obj("state")?.str("video_id")
    when {
        type == "movie" -> nav.navigate(Routes.player(type, id, m.obj("behaviorHints")?.str("defaultVideoId") ?: id))
        at != null && at != id -> nav.navigate(Routes.player(type, id, at))
        else -> nav.navigate(Routes.detail(type, id))
    }
}

// ------------------------------------------------------------------------------------------------ Home

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun HomeScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
    val ids = Cats.ids(st.settings)
    var chosen by rememberSaveable { mutableStateOf("all") }
    val cat = if (chosen in ids) chosen else "all"
    val rows = remember(st.addons, cat) { homeRows(st.addons, cat) }
    var top by remember(st.addons, cat) { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(st.addons, cat) { top = loadTop(topRows(rows, cat)) }
    var featured by remember { mutableStateOf<J?>(null) }
    val feature = { m: J -> featured = m; Ambient.art = backdropOf(m) ?: m.str("poster") }
    LaunchedEffect(top) { if (tv) top?.firstOrNull()?.let(feature) }
    val place = rememberPlace()
    val start = if (tv) pagePadding().calculateLeftPadding(LayoutDirection.Ltr) else 16.dp
    val sections: LazyListScope.() -> Unit = { homeSections(nav, st, cat, rows, top, start, place, if (tv) feature else null) }
    if (tv) {
        val lead = with(LocalDensity.current) { 46.dp.toPx() }
        val spec = remember(lead) { object : androidx.compose.foundation.gestures.BringIntoViewSpec { override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float) = offset - lead } }
        Box(Modifier.fillMaxSize()) {
            Backdrop(featured, Modifier.fillMaxWidth(0.94f).fillMaxHeight(0.8f).align(Alignment.TopEnd))
            Column(Modifier.fillMaxSize()) {
                Row(Modifier.padding(start = start, top = 20.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    ids.forEach { c -> Chip(Cats.label(c), c == cat, { chosen = c }) }
                }
                FeaturedInfo(featured, Modifier.fillMaxHeight(0.36f).padding(start = start, top = 8.dp, bottom = 10.dp).width(440.dp))
                CompositionLocalProvider(LocalBringIntoViewSpec provides spec) {
                    Crossfade(cat, animationSpec = tween(220), label = "cat") { _ -> LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 120.dp), content = sections) }
                }
            }
        }
        return
    }
    val list = rememberLazyListState()
    val conf = LocalConfiguration.current
    val heroH = minOf(conf.screenWidthDp * 1.3f, conf.screenHeightDp * 0.7f).dp
    val density = LocalDensity.current
    LaunchedEffect(cat) { list.scrollToItem(0) }
    val shade by remember { derivedStateOf { if (list.firstVisibleItemIndex > 0) 1f else (list.firstVisibleItemScrollOffset / with(density) { (heroH * 0.5f).toPx() }).coerceIn(0f, 1f) } }
    Box(Modifier.fillMaxSize()) {
        Crossfade(cat, animationSpec = tween(220), label = "cat") { c ->
            LazyColumn(Modifier.fillMaxSize(), if (c == cat) list else rememberLazyListState(), contentPadding = PaddingValues(bottom = 24.dp)) {
                item(key = "hero") { HeroCarousel(nav, c, top?.take(6), heroH) }
                sections()
            }
        }
        HomeBar(cat, ids, shade) { if (it != cat) chosen = it }
    }
}

/** Logo top-left and the filters under it; the bar darkens as the page scrolls (BobTV). */
@Composable
private fun HomeBar(cat: String, ids: List<String>, shade: Float, onPick: (String) -> Unit) {
    Box(Modifier.fillMaxWidth().background(K.bg.copy(alpha = 0.94f * shade)).windowInsetsPadding(WindowInsets.statusBars).height(92.dp)) {
        Logo(Modifier.align(Alignment.TopStart).padding(start = 16.dp, top = 4.dp))
        Segmented(ids.map(Cats::label), ids.indexOf(cat), { onPick(ids[it]) }, Modifier.align(Alignment.BottomCenter).padding(horizontal = 16.dp, vertical = 8.dp))
    }
}

/** Kolnoa's mark (its icon: a play sign on violet) and its name, the last letters in the accent like BobTV's "TV". */
@Composable
fun Logo(modifier: Modifier = Modifier) = Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp)) {
    Box(Modifier.size(30.dp).clip(RoundedCornerShape(8.dp)).background(Color(0xFF8B5CF6)), contentAlignment = Alignment.Center) {
        Icon(Icons.Rounded.PlayArrow, null, Modifier.size(24.dp), tint = Color.White)
    }
    Text(buildAnnotatedString { append("Kol"); withStyle(SpanStyle(color = Accent)) { append("noa") } }, color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.4).sp)
}

/** BobTV's slider: a dark track, the chosen one a white pill that slides over. */
@Composable
fun Segmented(labels: List<String>, at: Int, onPick: (Int) -> Unit, modifier: Modifier = Modifier) {
    val unit = 76.dp
    val x by animateDpAsState(unit * at.coerceAtLeast(0), androidx.compose.animation.core.spring(dampingRatio = 0.85f, stiffness = 600f), label = "seg")
    Box(modifier.height(34.dp).clip(CircleShape).background(Color(0xCC15161D)).padding(3.dp)) {
        Box(Modifier.offset(x = x).width(unit).fillMaxHeight().clip(CircleShape).background(Color.White))
        Row {
            labels.forEachIndexed { i, l ->
                val fg by animateColorAsState(if (i == at) Color(0xFF0A0B10) else Color.White.copy(alpha = 0.82f), tween(160), label = "segText")
                Box(Modifier.width(unit).fillMaxHeight().clip(CircleShape).clickable(remember { MutableInteractionSource() }, null) { onPick(i) }, contentAlignment = Alignment.Center) {
                    Text(l, color = fg, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                }
            }
        }
    }
}

/** The page under the banner, in BobTV's order: other filters open on their Top 10; All on what you watch. */
private fun LazyListScope.homeSections(nav: NavHostController, st: AppState, cat: String, rows: List<HRow>, top: List<J>?, start: Dp, place: Place, onFocus: ((J) -> Unit)?) {
    val topTen: () -> Unit = {
        if (top != null && top.size >= 5) item(key = "top10") {
            Column {
                HomeTitle(Cats.topLabel(cat), start)
                LazyRow(contentPadding = PaddingValues(start = start, end = 16.dp, top = 6.dp, bottom = 6.dp)) {
                    itemsIndexed(top.take(10), key = { _, m -> "t" + m.str("id") }) { i, m -> RankCard(nav, m, i + 1, place, onFocus) }
                }
            }
        }
    }
    if (cat != "all") topTen()
    val watching = st.continueWatching.filter { cat !in setOf("series", "movies") || it.str("type") == if (cat == "series") "series" else "movie" }
    if (watching.isNotEmpty()) item(key = "continue") {
        Column {
            HomeTitle("Continue watching", start)
            LazyRow(contentPadding = PaddingValues(start = start, end = 16.dp, top = 6.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items(watching, key = { "c" + it.str("_id") }) { item ->
                    val s = item.obj("state")!!
                    val dur = s.num("duration") ?: 0.0
                    val at = s.num("timeOffset") ?: 0.0
                    val id = item.str("_id")!!
                    val video = s.str("video_id") ?: id
                    WarmShown(item.str("type"), id, video)
                    val ep = Regex(":(\\d+):(\\d+)$").find(video)?.let { "S${it.groupValues[1]} E${it.groupValues[2]}" }
                    var full by remember(id) { mutableStateOf(item) }
                    LaunchedEffect(id) { runCatching { Addons.meta(Store.s.addons, item.str("type") ?: "movie", id) }.getOrNull()?.let { full = it } }
                    WatchingCard(item.str("name") ?: "", ep, backdropOf(full), item.str("poster"), backdropOf(full)?.let { _ -> full.str("logo") }, if (dur > 0) (at / dur).toFloat() else null,
                        if (dur > at && at > 0) fmtLeft(dur - at) else null, { nav.navigate(Routes.player(item.str("type") ?: "movie", id, video)) },
                        if (LocalTv.current) 240.dp else 232.dp, place.tile("c/$id")) { onFocus?.invoke(full); place.on("c/$id") }
                }
            }
        }
    }
    val mine = st.library.values.filter { !it.bool("removed") && !it.bool("temp") && (cat !in setOf("series", "movies") || it.str("type") == if (cat == "series") "series" else "movie") }
        .sortedByDescending { it.str("_mtime") ?: "" }.map { jsonOf("id" to it.str("_id"), "type" to it.str("type"), "name" to it.str("name"), "poster" to it.str("poster")) }
    if (mine.isNotEmpty()) item(key = "mylist") { PosterRow(nav, "My List", mine, start, place, onFocus) }
    if (cat == "all") topTen()
    val hide = top?.take(10)?.mapNotNull { it.str("id") }?.toSet() ?: emptySet()
    items(rows, key = { it.key }) { r -> CatalogRow(nav, r, hide, start, place, onFocus) }
    if (rows.isEmpty()) item { Empty("No catalogs yet", "Sign in with your Stremio account in Settings, or install addons.") }
}

@Composable
fun HomeTitle(text: String, start: Dp, modifier: Modifier = Modifier) =
    Text(text, modifier.padding(start = start, end = 16.dp, top = 22.dp, bottom = 6.dp), color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.2).sp, maxLines = 1, overflow = TextOverflow.Ellipsis)

@Composable
private fun CatalogRow(nav: NavHostController, r: HRow, hide: Set<String>, start: Dp, place: Place, onFocus: ((J) -> Unit)?) {
    var metas by remember(r.key) { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(r.key) { metas = runCatching { r.metas() }.getOrDefault(emptyList()) }
    val list = metas?.filter { it.str("id") !in hide }
    if (list != null && list.isEmpty()) return
    if (list == null) Column { HomeTitle(r.title, start); Box(Modifier.padding(start = start, top = 6.dp)) { SkeletonRow(posterW(), count = 6) } }
    else PosterRow(nav, r.title, list.take(30), start, place, onFocus, r.key)
}

@Composable
private fun posterW() = if (LocalTv.current) 124.dp else 112.dp

@Composable
fun PosterRow(nav: NavHostController, title: String, list: List<J>, start: Dp, place: Place, onFocus: ((J) -> Unit)?, key: String = title) = Column {
    HomeTitle(title, start)
    LazyRow(contentPadding = PaddingValues(start = start, end = 16.dp, top = 6.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(list, key = { it.str("id") ?: it.hashCode().toString() }) { m ->
            WarmShown(m.str("type"), m.str("id"))
            BobPoster(nav, m, posterW(), place, key + m.str("id"), onFocus)
        }
    }
}

/** BobTV's poster card: the picture, its name and a line of facts on it, "NEW EP" in the corner. */
@Composable
fun BobPoster(nav: NavHostController, m: J, w: Dp, place: Place, key: String, onFocus: ((J) -> Unit)?, modifier: Modifier = Modifier) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(10.dp)
    val focused by i.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) { onFocus?.invoke(m); place.on(key) } }
    var bounds by remember { mutableStateOf<Rect?>(null) }
    val fresh = newEpisode(m)
    Box(
        modifier.then(place.tile(key)).width(w).aspectRatio(2f / 3f).comesBack(i).focusRing(i, shape).clip(shape).background(K.surface2)
            .onGloballyPositioned { bounds = it.boundsInWindow() }.clickable(interactionSource = i, indication = null) { lastTile = bounds; openMeta(nav, m, bounds) },
    ) {
        m.str("poster")?.let { FadeImage(it, m.str("name"), Modifier.fillMaxSize()) }
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.55f to Color.Transparent, 1f to Color(0xE6000000))))
        Column(Modifier.align(Alignment.BottomStart).padding(horizontal = 8.dp, vertical = 7.dp)) {
            Text(m.str("name") ?: "", color = Color.White, fontSize = 12.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val facts = listOfNotNull(m.str("imdbRating")?.takeIf { it.isNotBlank() }?.let { "★ $it" }, genresOf(m).firstOrNull()).joinToString(" · ")
            if (facts.isNotEmpty()) Text(facts, color = Color(0xFFC3C7D3), fontSize = 9.sp, lineHeight = 11.sp, maxLines = 1)
        }
        if (fresh) Text("NEW EP", Modifier.padding(6.dp).clip(RoundedCornerShape(4.dp)).background(Accent).padding(horizontal = 6.dp, vertical = 2.dp),
            color = Color.White, fontSize = 9.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.sp)
    }
}

/** A Top 10 place: the big outlined number, the poster over its right side. */
@Composable
private fun RankCard(nav: NavHostController, m: J, n: Int, place: Place, onFocus: ((J) -> Unit)?) {
    val w = posterW()
    val h = w * 1.5f
    val num = with(LocalDensity.current) { (h * 0.95f).toSp() }
    Box(Modifier.width(if (n >= 10) w + 84.dp else w + 64.dp).height(h)) {
        val style = TextStyle(fontSize = num, lineHeight = num, fontWeight = FontWeight.Bold, letterSpacing = (-0.06f * num.value).sp)
        val dy = with(LocalDensity.current) { (num.toDp() * 0.2f) }
        Text("$n", Modifier.align(Alignment.BottomStart).offset(y = dy), style = style.copy(color = Color(0xFF16181E)))
        Text("$n", Modifier.align(Alignment.BottomStart).offset(y = dy), style = style.copy(color = Color(0xFFB9BEC8), drawStyle = Stroke(with(LocalDensity.current) { 2.dp.toPx() })))
        BobPoster(nav, m, w, place, "t/" + m.str("id"), onFocus, Modifier.align(Alignment.BottomEnd))
    }
}

/** The banner: the filter's top titles one after another (every 7 s, or a swipe), page dots under it. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HeroCarousel(nav: NavHostController, cat: String, slides: List<J>?, height: Dp) {
    Box(Modifier.fillMaxWidth().height(height)) {
        if (slides.isNullOrEmpty()) return@Box
        val pager = rememberPagerState { slides.size }
        LaunchedEffect(pager.settledPage, slides) { delay(7000); pager.animateScrollToPage((pager.settledPage + 1) % slides.size, animationSpec = tween(600)) }
        HorizontalPager(pager, Modifier.fillMaxSize(), key = { slides[it].str("id") ?: "$it" }) { p -> HeroSlide(nav, slides[p], Cats.heroTag(cat, p + 1)) }
        Row(Modifier.align(Alignment.BottomCenter).padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
            repeat(slides.size) { i ->
                val on = pager.currentPage == i
                val wd by animateDpAsState(if (on) 20.dp else 6.dp, tween(420), label = "dot")
                Box(Modifier.width(wd).height(6.dp).clip(CircleShape).background(if (on) Color.White else Color.White.copy(alpha = 0.35f)))
            }
        }
    }
}

@Composable
private fun HeroSlide(nav: NavHostController, m: J, tag: String) {
    val st by Store.state.collectAsStateWithLifecycle()
    var bounds by remember { mutableStateOf<Rect?>(null) }
    Box(Modifier.fillMaxSize().onGloballyPositioned { bounds = it.boundsInWindow() }.clickable(remember { MutableInteractionSource() }, null) { openMeta(nav, m, bounds) }) {
        AsyncImage(posterLarge(m), m.str("name"), Modifier.fillMaxSize(), contentScale = ContentScale.Crop, alignment = Alignment.TopCenter)
        Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0f to Color.Black.copy(alpha = 0.55f), 0.22f to Color.Transparent, 0.5f to Color.Transparent, 0.78f to K.bg.copy(alpha = 0.7f), 1f to K.bg)))
        Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 20.dp, end = 20.dp, bottom = 22.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(tag, Modifier.clip(CircleShape).background(Color(0xB30A0B10)).border(1.dp, Color(0x40DCE1E8), CircleShape).padding(horizontal = 12.dp, vertical = 5.dp),
                color = Color(0xFFDCE1E8), fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.8.sp)
            val name = m.str("name") ?: ""
            Text(name, Modifier.padding(top = 8.dp), color = Color.White, fontSize = if (name.length > 28) 26.sp else 32.sp, lineHeight = if (name.length > 28) 26.sp else 31.sp,
                fontWeight = FontWeight.Bold, letterSpacing = (-0.6).sp, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val meta = listOfNotNull(m.str("imdbRating")?.takeIf { it.isNotBlank() }?.let { "★ $it" }, yearOf(m), genresOf(m).take(3).joinToString(" · ").ifEmpty { null }).joinToString("   ")
            Text(meta, Modifier.padding(top = 10.dp), color = Color(0xFFC3C7D3), fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1)
            Row(Modifier.padding(top = 16.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                HeroButton("Play", Icons.Rounded.PlayArrow, true) { playMeta(nav, m) }
                val mine = inMyList(st, m.str("id"))
                HeroButton("My List", if (mine) Icons.Rounded.Check else Icons.Rounded.Add, false) { toggleMyList(m) }
                HeroButton(null, Icons.Outlined.Info, false) { openMeta(nav, m, bounds) }
            }
        }
    }
}

@Composable
private fun HeroButton(label: String?, icon: androidx.compose.ui.graphics.vector.ImageVector, primary: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(12.dp)
    Row(
        Modifier.height(44.dp).then(if (label == null) Modifier.width(44.dp) else Modifier).clip(shape).background(if (primary) Color(0xFFE4E6EC) else Color(0xCC24252C))
            .clickable(onClick = onClick).padding(horizontal = if (label == null) 0.dp else 20.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
    ) {
        val fg = if (primary) Color(0xFF0A0B10) else Color.White
        Icon(icon, label, Modifier.size(if (label == null) 18.dp else 20.dp), tint = fg)
        if (label != null) Text(label, color = fg, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
}
