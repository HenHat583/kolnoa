package com.kolnoa.app.ui

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import com.kolnoa.app.data.Store
import com.kolnoa.app.data.str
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
    fun player(type: String, id: String, video: String, t: Double? = null, stream: String? = null) =
        "player?type=${e(type)}&id=${e(id)}&video=${e(video)}&t=${t ?: -1.0}&s=${e(stream)}"
    fun watch(ch: String, group: String, from: Long? = null) = "watch/${e(ch)}?g=${e(group)}&from=${from ?: -1}"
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
            st.profileId == null -> ProfilesScreen()
            else -> AppNav()
        }
    }
}

@Composable
private fun AppNav() {
    val nav = rememberNavController()
    val tv = LocalTv.current
    val entry by nav.currentBackStackEntryAsState()
    val route = entry?.destination?.route?.substringBefore('?')?.substringBefore('/') ?: "home"
    val shell = TABS.any { it.route == route }
    val host = @Composable { m: Modifier -> Host(nav, m) }
    if (!shell) return host(Modifier.fillMaxSize())
    if (tv) {
        Row(Modifier.fillMaxSize()) {
            SideNav(route) { go(nav, it) }
            host(Modifier.weight(1f).fillMaxHeight())
        }
    } else {
        Scaffold(
            containerColor = K.bg,
            bottomBar = {
                NavigationBar(containerColor = K.surface) {
                    TABS.filter { it.route != "library" }.forEach { t ->
                        NavigationBarItem(
                            selected = route == t.route, onClick = { go(nav, t.route) },
                            icon = { Icon(t.icon, t.label) }, label = { Text(t.label, fontSize = 10.sp, maxLines = 1) },
                            colors = NavigationBarItemDefaults.colors(indicatorColor = K.surface2, selectedIconColor = K.accent2, unselectedIconColor = K.muted, selectedTextColor = K.text, unselectedTextColor = K.muted),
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

@Composable
private fun SideNav(current: String, onGo: (String) -> Unit) {
    val st by Store.state.collectAsStateWithLifecycle()
    // 7 entries + profile don't fit a 1080p TV in one screen: scrolls, and the focused entry is brought into view.
    Column(
        Modifier.fillMaxHeight().width(104.dp).background(K.surface).verticalScroll(rememberScrollState()).padding(vertical = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        Text("K", Modifier.padding(bottom = 4.dp), color = K.accent2, fontSize = 24.sp)
        TABS.forEach { t ->
            val i = rememberInteraction()
            val on = current == t.route
            Column(
                Modifier.width(90.dp).focusRing(i, RoundedCornerShape(12.dp), 1.03f).clip(RoundedCornerShape(12.dp))
                    .background(if (on) K.surface2 else Color.Transparent)
                    .clickable(interactionSource = i, indication = null) { onGo(t.route) }.padding(vertical = 6.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Icon(t.icon, null, tint = if (on) K.accent2 else K.muted, modifier = Modifier.size(22.dp))
                Text(t.label, color = if (on) K.text else K.muted, fontSize = 11.sp, maxLines = 1)
            }
        }
        val i = rememberInteraction()
        Text(
            st.profile?.str("avatar") ?: "🙂",
            Modifier.focusRing(i, RoundedCornerShape(12.dp)).clickable(interactionSource = i, indication = null) { Store.leaveProfile() }.padding(6.dp),
            fontSize = 26.sp,
        )
    }
}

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
        composable("player?type={type}&id={id}&video={video}&t={t}&s={s}") { b ->
            val a = b.arguments!!
            PlayerScreen(nav, a.getString("type")!!, a.getString("id")!!, a.getString("video")!!,
                a.getString("t")?.toDoubleOrNull()?.takeIf { it >= 0 }, a.getString("s")?.ifEmpty { null })
        }
        composable("watch/{ch}?g={g}&from={from}") { b ->
            val a = b.arguments!!
            LivePlayerScreen(nav, a.getString("ch")!!, a.getString("g") ?: "", a.getString("from")?.toLongOrNull()?.takeIf { it > 0 })
        }
    }
}
