package com.kolnoa.app.ui

import android.net.Uri
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Explore
import androidx.compose.material.icons.filled.FiberManualRecord
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LiveTv
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.VideoLibrary
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Badge
import androidx.compose.material3.BadgedBox
import com.kolnoa.app.data.Store
import com.kolnoa.app.data.Updater
import com.kolnoa.app.data.ALL
import com.kolnoa.app.data.ChannelCache
import com.kolnoa.app.data.bool
import com.kolnoa.app.data.str
import com.kolnoa.app.data.strs
import com.kolnoa.app.ui.screens.GuideScreen
import com.kolnoa.app.ui.screens.DetailScreen
import com.kolnoa.app.ui.screens.DiscoverScreen
import com.kolnoa.app.ui.screens.HomeScreen
import com.kolnoa.app.ui.screens.LibraryScreen
import com.kolnoa.app.ui.screens.LivePlayerScreen
import com.kolnoa.app.ui.screens.LiveScreen
import com.kolnoa.app.ui.screens.PlayerScreen
import com.kolnoa.app.ui.screens.ProfilesScreen
import com.kolnoa.app.ui.screens.RecordingsScreen
import com.kolnoa.app.ui.screens.SearchScreen
import com.kolnoa.app.ui.screens.SettingsScreen

private data class Tab(val route: String, val label: String, val icon: ImageVector)
private val TABS = listOf(
    Tab("home", "Home", Icons.Filled.Home),
    Tab("live", "Live TV", Icons.Filled.LiveTv),
    Tab("discover", "Discover", Icons.Filled.Explore),
    Tab("search", "Search", Icons.Filled.Search),
    Tab("library", "Library", Icons.Filled.VideoLibrary),
    Tab("recordings", "Recordings", Icons.Filled.FiberManualRecord),
    Tab("settings", "Settings", Icons.Filled.Settings),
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
    Box(Modifier.fillMaxSize().background(K.bg)) {
        when {
            error != null -> Empty("Kolnoa couldn't start", error)
            !st.loaded -> Loading("Starting Kolnoa…", Modifier.align(Alignment.Center))
            st.profileId == null -> { AmbientLight(); ProfilesScreen() }
            else -> AppNav()
        }
    }
}

private var resumed = false

@Composable
private fun AppNav() {
    val nav = rememberNavController()
    val tv = LocalTv.current
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route?.substringBefore('?')?.substringBefore('/') ?: "home"
    val shell = TABS.any { it.route == route }
    val upd by Updater.state.collectAsStateWithLifecycle()
    val hasUpdate = upd is Updater.S.Available || upd is Updater.S.Downloading || upd is Updater.S.Ready
    val host = @Composable { m: Modifier -> Host(nav, m) }
    // Like a TV box: open on the last channel watched (once per app start, not on every profile switch or rotation).
    LaunchedEffect(Unit) {
        if (resumed) return@LaunchedEffect
        resumed = true
        val s = Store.s
        val id = s.tv.strs("recent").firstOrNull() ?: return@LaunchedEffect
        if (!s.settings.bool("startOnLive") || s.sources.isEmpty()) return@LaunchedEffect
        if (runCatching { ChannelCache.get() }.getOrNull()?.any { it.str("id") == id } == true) nav.navigate(Routes.watch(id, ALL))
    }
    if (route != "player" && route != "watch") UpdatePopup() // never over something playing
    PreviewCard(nav)
    if (!shell) return host(Modifier.fillMaxSize())
    if (tv) {
        Box(Modifier.fillMaxSize()) {
            AmbientLight()
            host(Modifier.fillMaxSize().padding(start = RAIL))
            SideNav(route, hasUpdate) { go(nav, it) }
        }
    } else {
        AmbientLight()
        Scaffold(
            containerColor = Color.Transparent,
            contentWindowInsets = WindowInsets(0, 0, 0, 0), // screens draw under the status bar (the home hero) and pad themselves
            bottomBar = {
                NavigationBar(containerColor = K.bg.copy(alpha = 0.96f)) {
                    TABS.filter { it.route != "library" }.forEach { t ->
                        NavigationBarItem(
                            selected = route == t.route, onClick = { go(nav, t.route) },
                            icon = { if (t.route == "settings" && hasUpdate) BadgedBox(badge = { Badge() }) { Icon(t.icon, t.label) } else Icon(t.icon, t.label) }, label = { Text(t.label, fontSize = 10.sp, maxLines = 1) },
                            colors = NavigationBarItemDefaults.colors(indicatorColor = Color.White.copy(alpha = 0.1f), selectedIconColor = K.text, unselectedIconColor = K.muted, selectedTextColor = K.text, unselectedTextColor = K.muted),
                        )
                    }
                }
            },
        ) { pad -> host(Modifier.padding(pad).fillMaxSize()) }
    }
}

private fun go(nav: NavHostController, route: String) = nav.navigate(route) {
    popUpTo("home") { saveState = true }
    launchSingleTop = true
    restoreState = true
}

/** TV: a slim icon rail that widens to show labels while the remote is in it, drawn over the content. */
@Composable
private fun SideNav(current: String, hasUpdate: Boolean, onGo: (String) -> Unit) {
    val st by Store.state.collectAsStateWithLifecycle()
    var open by remember { mutableStateOf(false) }
    val w by animateDpAsState(if (open) 220.dp else RAIL, spring(dampingRatio = 0.9f, stiffness = 600f), label = "rail")
    val fade = if (open) 240.dp else 0.dp
    Box(
        Modifier.fillMaxHeight().width(w + fade)
            .background(Brush.horizontalGradient(0f to K.bg.copy(alpha = 0.95f), w / (w + fade) to K.bg.copy(alpha = 0.95f), 1f to K.bg.copy(alpha = 0f)))
            .onFocusChanged { open = it.hasFocus },
    ) {
        Column(
            Modifier.fillMaxHeight().verticalScroll(rememberScrollState()).padding(vertical = 18.dp, horizontal = 12.dp).width(196.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Box(Modifier.padding(start = 6.dp, bottom = 18.dp).size(40.dp).clip(RoundedCornerShape(12.dp))
                .background(Brush.linearGradient(listOf(Color(0xFFA597F5), Color(0xFF7563E3)))), contentAlignment = Alignment.Center) {
                Text("K", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
            }
            TABS.forEach { t ->
                val i = rememberInteraction()
                val on = current == t.route
                val focused by i.collectIsFocusedAsState()
                Row(
                    Modifier.width(if (open) 196.dp else 52.dp).clip(RoundedCornerShape(12.dp))
                        .background(if (focused) K.text else if (on) Color.White.copy(alpha = 0.08f) else Color.Transparent)
                        .clickable(interactionSource = i, indication = null) { onGo(t.route) }.padding(horizontal = 14.dp, vertical = 11.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    Icon(t.icon, null, tint = if (focused) K.bg else if (on) K.text else K.muted, modifier = Modifier.size(24.dp))
                    Text(t.label, color = if (focused) K.bg else if (on) K.text else K.muted, fontSize = 16.sp, maxLines = 1, softWrap = false,
                        fontWeight = if (on || focused) FontWeight.SemiBold else FontWeight.Normal)
                    if (t.route == "settings" && hasUpdate) Box(Modifier.size(8.dp).clip(CircleShape).background(K.accent2))
                }
            }
            Spacer(Modifier.height(18.dp))
            val i = rememberInteraction()
            val focused by i.collectIsFocusedAsState()
            Row(
                Modifier.width(if (open) 196.dp else 52.dp).clip(RoundedCornerShape(12.dp)).background(if (focused) K.text else Color.Transparent)
                    .clickable(interactionSource = i, indication = null) { Store.leaveProfile() }.padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(st.profile?.str("avatar") ?: "🙂", fontSize = 24.sp)
                Text(st.profile?.str("name") ?: "", color = if (focused) K.bg else K.text, fontSize = 15.sp, maxLines = 1, softWrap = false)
            }
        }
    }
}

private val RAIL = 76.dp

@Composable
private fun Host(nav: NavHostController, modifier: Modifier) {
    NavHost(nav, startDestination = "home", modifier = modifier) {
        composable("home") { HomeScreen(nav) }
        composable("discover") { DiscoverScreen(nav) }
        composable("search") { SearchScreen(nav) }
        composable("library") { LibraryScreen(nav) }
        composable("live") { LiveScreen(nav) }
        composable("recordings") { RecordingsScreen(nav) }
        composable("settings") { SettingsScreen() }
        composable("detail/{type}/{id}?video={video}") { b ->
            val a = b.arguments!!
            DetailScreen(nav, a.getString("type")!!, a.getString("id")!!, a.getString("video")?.ifEmpty { null })
        }
        composable("player?type={type}&id={id}&video={video}&t={t}&s={s}&panel={panel}") { b ->
            val a = b.arguments!!
            PlayerScreen(nav, a.getString("type")!!, a.getString("id")!!, a.getString("video")!!,
                a.getString("t")?.toDoubleOrNull()?.takeIf { it >= 0 }, a.getString("s")?.ifEmpty { null }, a.getString("panel")?.ifEmpty { null })
        }
        composable("guide?g={g}") { b -> GuideScreen(nav, b.arguments?.getString("g")?.ifEmpty { null } ?: ALL) }
        composable("watch/{ch}?g={g}&from={from}") { b ->
            val a = b.arguments!!
            LivePlayerScreen(nav, a.getString("ch")!!, a.getString("g") ?: "", a.getString("from")?.toLongOrNull()?.takeIf { it > 0 })
        }
    }
}
