package com.kolnoa.app.ui

import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.focus.FocusDirection
import android.net.Uri
import androidx.compose.animation.*
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material.icons.rounded.FavoriteBorder
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import kotlinx.coroutines.launch
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.screens.*
import kotlinx.coroutines.delay

private data class Tab(val route: String, val label: String, val icon: ImageVector)
private val TABS = listOf(
    Tab("home", "Home", Icons.Outlined.Home),
    Tab("search", "Search", Icons.Outlined.Search),
    Tab("browse", "Browse", Icons.Outlined.GridView),
    Tab("library", "My List", Icons.Rounded.FavoriteBorder),
    Tab("settings", "Settings", Icons.Outlined.Settings),
)

/** Navigation helpers: every screen gets plain strings; nothing is URL-unsafe. */
object Routes {
    private fun e(s: String?) = Uri.encode(s ?: "")
    fun detail(type: String, id: String, video: String? = null) = "detail/${e(type)}/${e(id)}?video=${e(video)}"
    fun player(type: String, id: String, video: String, t: Double? = null, stream: String? = null, panel: String? = null) =
        "player?type=${e(type)}&id=${e(id)}&video=${e(video)}&t=${t ?: -1.0}&s=${e(stream)}&panel=${e(panel)}"
    fun watch(ch: String, group: String, from: Long? = null) = "watch/${e(ch)}?g=${e(group)}&from=${from ?: -1}"
    fun guide(group: String) = "guide?g=${e(group)}"
}

@Composable
fun Root() {
    val st by Store.state.collectAsStateWithLifecycle()
    var error by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(Unit) { runCatching { Store.load() }.onFailure { error = it.message } }
    val stage = when { error != null -> "error"; !st.loaded -> "loading"; st.profileId == null -> "profiles"; else -> "app" }
    Crossfade(stage, Modifier.fillMaxSize().background(K.bg), tween(260), label = "stage") { s ->
        Box(Modifier.fillMaxSize()) {
            when (s) {
                "error" -> Empty("Kolnoa couldn't start", error, Modifier.align(Alignment.Center))
                "loading" -> Loading("Starting Kolnoa…", Modifier.align(Alignment.Center))
                "profiles" -> { AmbientLight(); ProfilesScreen() }
                else -> AppNav()
            }
        }
    }
}

private var resumed = false
private val RAIL = 84.dp
private val BAR = 64.dp
/** Pages without artwork: no light behind them. */
private val PLAIN = setOf("live", "guide", "recordings", "settings", "browse")

@Composable
private fun AppNav() {
    DisposableEffect(Unit) { onDispose { enterPage = true } } // back from "Who's watching?" the page takes the remote again, not the side menu
    val nav = rememberNavController()
    val tv = LocalTv.current
    val focus = LocalFocusManager.current
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route?.substringBefore('?')?.substringBefore('/') ?: "home"
    val shell = TABS.any { it.route == route }
    val watching = route in PLAYERS
    val upd by Updater.state.collectAsStateWithLifecycle()
    val hasUpdate = upd is Updater.S.Available || upd is Updater.S.Downloading || upd is Updater.S.Ready
    // Like a TV box: open on the last channel watched (once per app start, not on every profile switch or rotation).
    val appCtx = androidx.compose.ui.platform.LocalContext.current.applicationContext
    LaunchedEffect(Unit) { LiveWarm.start(appCtx); HomeWarm.start() } // Live TV, its guide and the last channel; Home's sources
    LaunchedEffect(Unit) {
        if (resumed) return@LaunchedEffect
        resumed = true
        val s = Store.s
        val id = s.tv.strs("recent").firstOrNull() ?: return@LaunchedEffect
        if (!s.settings.bool("startOnLive") || s.sources.isEmpty()) return@LaunchedEffect
        if (runCatching { ChannelCache.get() }.getOrNull()?.any { it.str("id") == id } == true) nav.navigate(Routes.watch(id, ALL))
    }
    // Back in the app (or another profile picked): what other devices watched meanwhile (Stremio account sync).
    androidx.lifecycle.compose.LifecycleResumeEffect(Unit) { Store.scope.launch { Store.refreshLibrary() }; onPauseOrDispose {} }
    if (!watching) UpdatePopup() // never over something playing
    PreviewCard(nav)
    Box(Modifier.fillMaxSize()) {
        AmbientLight(route !in PLAIN, Modifier.graphicsLayer { alpha = if (watching) 0f else 1f })
        Host(nav)
        // What scrolls under the clock fades out before it gets there.
        if (!tv && !watching) Box(Modifier.fillMaxWidth().windowInsetsTopHeight(WindowInsets.statusBars.add(WindowInsets(top = 32.dp))).background(Brush.verticalGradient(0f to K.bg.copy(alpha = 0.8f), 0.4f to K.bg.copy(alpha = 0.5f), 0.7f to K.bg.copy(alpha = 0.16f), 1f to K.bg.copy(alpha = 0f))))
        if (tv) AnimatedVisibility(shell, enter = fadeIn(tween(200, 80)), exit = fadeOut(tween(80))) { SideNav(route, hasUpdate) {
            if (it == route) focus.moveFocus(FocusDirection.Right) else { enterPage = true; go(nav, it) }
        } }
        else if (!watching) AnimatedVisibility(shell, Modifier.align(Alignment.BottomCenter), enter = slideInVertically(Motion.slow()) { it }, exit = slideOutVertically(tween(160)) { it }) { BottomBar(route, hasUpdate) { go(nav, it) } }
    }
}

private fun go(nav: NavHostController, route: String) = nav.navigate(route) {
    popUpTo("home") { saveState = true }
    launchSingleTop = true
    restoreState = true
}

/** The menu's icon, with a dot while an update waits. */
@Composable
private fun TabIcon(t: Tab, hasUpdate: Boolean, tint: Color, label: String?) = Box {
    Icon(t.icon, label, Modifier.size(24.dp), tint = tint)
    if (t.route == "settings" && hasUpdate) Box(Modifier.align(Alignment.TopEnd).offset(3.dp, (-2).dp).size(8.dp).clip(CircleShape).background(K.live))
}

/** Phone: the places along the bottom; a soft light slides to the one you are in. */
@Composable
private fun BottomBar(current: String, hasUpdate: Boolean, onGo: (String) -> Unit) {
    val tabs = TABS
    val at = animateFloatAsState(tabs.indexOfFirst { it.route == current }.coerceAtLeast(0).toFloat(), Motion.std(), label = "bar")
    Row(
        Modifier.fillMaxWidth().background(K.bg.copy(alpha = 0.97f)).navigationBarsPadding().height(BAR).drawBehind {
            val w = size.width / tabs.size
            val pill = Size(minOf(56.dp.toPx(), w - 6.dp.toPx()), 30.dp.toPx())
            drawRoundRect(com.kolnoa.app.ui.screens.Accent.copy(alpha = 0.26f), Offset(w * (at.value + 0.5f) - pill.width / 2, 7.dp.toPx()), pill, CornerRadius(pill.height / 2))
        },
    ) {
        tabs.forEach { t ->
            val on = current == t.route
            val tint by animateColorAsState(if (on) K.text else K.dim, tween(160), label = "tab")
            Column(
                Modifier.weight(1f).fillMaxHeight().selectable(on, remember { MutableInteractionSource() }, null, role = Role.Tab) { onGo(t.route) }.padding(top = 11.dp),
                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                TabIcon(t, hasUpdate, tint, t.label)
                Text(t.label, color = tint, fontSize = 11.sp, lineHeight = 13.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.Medium, maxLines = 1)
            }
        }
    }
}

private val ITEM = 48.dp
private val STEP = 52.dp // an item and the gap under it

/**
 * TV: a rail of icons over the page. With the remote in it the names come out over a soft shade and one light slides from
 * place to place under the remote. The page under it never moves.
 */
@Composable
private fun SideNav(current: String, hasUpdate: Boolean, onGo: (String) -> Unit) {
    val st by Store.state.collectAsStateWithLifecycle()
    var inside by remember { mutableStateOf(false) }
    val open = inside && !enterPage
    var on by remember { mutableIntStateOf(0) } // under the remote; TABS.size = the profile
    val p = animateFloatAsState(if (open) 1f else 0f, spring(dampingRatio = 1f, stiffness = 500f), label = "nav")
    val light = remember { Animatable(0f) }
    val y = { n: Int -> n * STEP.value + if (n == TABS.size) 14f else 0f }
    LaunchedEffect(on, open) { if (!open || p.value < 0.05f) light.snapTo(y(on)) else light.animateTo(y(on), Motion.pill()) }
    val here = remember { FocusRequester() }
    Box(Modifier.fillMaxHeight().width(560.dp).graphicsLayer { alpha = p.value }.background(Brush.horizontalGradient(0f to K.bg, 0.46f to K.bg.copy(alpha = 0.95f), 0.7f to K.bg.copy(alpha = 0.66f), 1f to K.bg.copy(alpha = 0f))))
    Column(Modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(start = 16.dp, top = 22.dp, bottom = 18.dp)) {
        Box(Modifier.padding(start = 17.dp, bottom = 16.dp).height(28.dp), contentAlignment = Alignment.CenterStart) {
            Text("K", Modifier.graphicsLayer { alpha = 1 - p.value }, color = K.text, fontSize = 22.sp, fontWeight = FontWeight.Bold)
            Text("Kolnoa", Modifier.wrapContentWidth(Alignment.Start, unbounded = true).graphicsLayer { alpha = p.value }, color = K.text, fontSize = 22.sp, fontWeight = FontWeight.Bold)
        }
        Column(
            Modifier.onFocusChanged { inside = it.hasFocus }.onPreviewKeyEvent { enterPage = false; false }.focusProperties { onEnter = { here.requestFocus() } }.focusGroup().drawBehind {
                val w = (ITEM + 164.dp * p.value).toPx()
                fun pill(top: Float, c: Color) = drawRoundRect(c, Offset(0f, top.dp.toPx()), Size(w, ITEM.toPx()), CornerRadius(ITEM.toPx() / 2))
                TABS.indexOfFirst { it.route == current }.takeIf { it >= 0 }?.let { pill(y(it), K.fill2) }
                if (p.value > 0f) pill(light.value, K.text.copy(alpha = p.value))
            },
        ) {
            @Composable
            fun Item(n: Int, label: String, modifier: Modifier, onClick: () -> Unit, icon: @Composable (Color) -> Unit) {
                val i = rememberInteraction()
                val lit = open && on == n
                val fg by animateColorAsState(if (lit) K.ink else if (n < TABS.size && TABS[n].route == current) K.text else K.muted, tween(if (lit) 90 else 60, if (lit) 50 else 0), label = "navText")
                Row(
                    modifier.height(ITEM).width(if (open) 212.dp else ITEM).onFocusChanged { if (it.isFocused) on = n }
                        .clickable(interactionSource = i, indication = null, onClick = onClick).padding(start = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(24.dp), contentAlignment = Alignment.Center) { icon(fg) }
                    Text(label, Modifier.wrapContentWidth(Alignment.Start, unbounded = true).padding(start = 18.dp).graphicsLayer { alpha = p.value; translationX = (p.value - 1f) * 10.dp.toPx() },
                        color = fg, fontSize = 16.sp, fontWeight = FontWeight.Medium, maxLines = 1, softWrap = false)
                }
            }
            TABS.forEachIndexed { n, t ->
                Item(n, t.label, (if (t.route == current) Modifier.focusRequester(here) else Modifier).padding(bottom = STEP - ITEM), { onGo(t.route) }) { TabIcon(t, hasUpdate, it, null) }
            }
            Item(TABS.size, st.profile?.str("name") ?: "", Modifier.padding(top = 14.dp), { Store.leaveProfile() }) {
                Text(st.profile?.str("avatar") ?: "🙂", Modifier.wrapContentSize(unbounded = true), fontSize = 21.sp)
            }
        }
    }
}

private val PLAYERS = setOf("player", "watch")
/** While the page that is opening waits for something on it to be on: it takes the remote then, and the side menu, which has it
 *  until then, stays closed. */
private var enterPage by mutableStateOf(true)

/** One of the menu's pages: clear of the rail on a TV and of the bar on a phone. */
@Composable
private fun Page(tab: Boolean = true, content: @Composable () -> Unit) {
    val tv = LocalTv.current
    val f = remember { FocusRequester() }
    if (tv) LaunchedEffect(Unit) {
        repeat(150) { if (!enterPage || runCatching { f.requestFocus(FocusDirection.Down) }.getOrDefault(false)) { enterPage = false; return@LaunchedEffect }; delay(60) }
        enterPage = false
    }
    val bar = if (tv || !tab) 0.dp else BAR + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
    Box(Modifier.fillMaxSize().padding(start = if (tv && tab) RAIL else 0.dp, bottom = bar).focusRequester(f)
        .focusProperties { onEnter = { if (requestedFocusDirection == FocusDirection.Right) runCatching { lastOn?.requestFocus() } } }.focusGroup()) { content() }
}

@Composable
private fun Host(nav: NavHostController) {
    fun plays(e: androidx.navigation.NavBackStackEntry) = e.destination.route?.substringBefore('?')?.substringBefore('/') in PLAYERS
    // Pages change through a short dark beat: the old one is gone before the new one comes a little closer. A player is simply there
    // (the preview card has already grown into it), and leaving it fades the page back in.
    val come = fadeIn(tween(200, 70)) + scaleIn(Motion.slow(), 0.985f)
    NavHost(
        nav, startDestination = "home", modifier = Modifier.fillMaxSize(),
        enterTransition = { if (plays(targetState)) EnterTransition.None else come }, exitTransition = { if (plays(targetState)) ExitTransition.None else fadeOut(tween(80)) },
        popEnterTransition = { if (plays(targetState)) EnterTransition.None else fadeIn(tween(200, 70)) + scaleIn(Motion.slow(), 1.012f) },
        popExitTransition = { fadeOut(if (plays(initialState)) snap() else tween(80)) }, // a video goes dark at once: its last frame would stay over the page until the fade ends
    ) {
        composable("home") { Page { HomeScreen(nav) } }
        composable("browse") { Page { BrowseScreen(nav) } }
        composable("discover") { Page(false) { DiscoverScreen(nav) } }
        composable("service/{id}") { b -> Page(false) { ServiceScreen(nav, b.arguments!!.getString("id")!!) } }
        composable("search") { Page { SearchScreen(nav) } }
        composable("library") { Page { LibraryScreen(nav) } }
        composable("live") { Page(false) { CodexLiveScreen(nav) } }
        composable("recordings") { Page(false) { RecordingsScreen(nav) } }
        composable("settings") { Page { SettingsScreen() } }
        composable("detail/{type}/{id}?video={video}") { b ->
            val a = b.arguments!!
            DetailScreen(nav, a.getString("type")!!, a.getString("id")!!, a.getString("video")?.ifEmpty { null })
        }
        playerRoute(this, nav)
        composable("guide?g={g}") { b -> CodexGuideScreen(nav, b.arguments?.getString("g")?.ifEmpty { null } ?: ALL) }
        composable("watch/{ch}?g={g}&from={from}") { b ->
            val a = b.arguments!!
            LivePlayerScreen(nav, a.getString("ch")!!, a.getString("g") ?: "", a.getString("from")?.toLongOrNull()?.takeIf { it > 0 })
        }
    }
}

/** The player's route: in the app's NavHost, and in the phone's PlayerActivity (its next episode). */
fun playerRoute(g: androidx.navigation.NavGraphBuilder, nav: NavHostController) =
    g.composable("player?type={type}&id={id}&video={video}&t={t}&s={s}&panel={panel}") { b ->
        val a = b.arguments!!
        PlayerScreen(nav, a.getString("type")!!, a.getString("id")!!, a.getString("video")!!,
            a.getString("t")?.toDoubleOrNull()?.takeIf { it >= 0 }, a.getString("s")?.ifEmpty { null }, a.getString("panel")?.ifEmpty { null })
    }
