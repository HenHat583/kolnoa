package com.kolnoa.app.ui.screens

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.clickable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.CalendarMonth
import androidx.compose.material.icons.rounded.Explore
import androidx.compose.material.icons.rounded.FiberManualRecord
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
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
import java.net.URLEncoder

/** Streaming services (BobTV's Networks): what's on each comes from the public TMDB Stremio addon's watch-provider lists,
 *  with IMDb ids, so every title opens and plays like any other. */
object Services {
    class S(val id: String, val name: String, val top: Color, val bottom: Color)
    val ALL = listOf(
        S("nfx", "Netflix", Color(0xFFE50914), Color(0xFF5C0306)),
        S("amp", "Prime Video", Color(0xFF1A98FF), Color(0xFF0A3A6B)),
        S("dnp", "Disney+", Color(0xFF1E5BC6), Color(0xFF0A1C45)),
        S("atp", "Apple TV+", Color(0xFF4A4A50), Color(0xFF121214)),
        S("hbm", "HBO Max", Color(0xFF2B4BFF), Color(0xFF0B1470)),
        S("hlu", "Hulu", Color(0xFF17B86A), Color(0xFF07452A)),
        S("pmp", "Paramount+", Color(0xFF0064FF), Color(0xFF00205E)),
        S("pcp", "Peacock", Color(0xFF6B4BD8), Color(0xFF1B1240)),
        S("cru", "Crunchyroll", Color(0xFFF47521), Color(0xFF6B2A06)),
        S("dpe", "Discovery+", Color(0xFF2175D9), Color(0xFF0A2850)),
    )
    private const val BASE = "https://tmdb.elfhosted.com"
    // Written out by hand: the addon reads the config in this key order (else it answers with TMDB ids).
    private fun config(id: String): String {
        val cats = listOf("movie", "series").joinToString(",") { "{\"id\":\"streaming.$id\",\"type\":\"$it\",\"enabled\":true}" }
        return URLEncoder.encode("{\"language\":\"en-US\",\"catalogs\":[$cats],\"streaming\":[\"$id\"],\"returnImdbId\":true}", "UTF-8").replace("+", "%20")
    }
    suspend fun titles(id: String, type: String, skip: Int): List<J> {
        val url = "$BASE/${config(id)}/catalog/$type/streaming.$id${if (skip > 0) "/skip=$skip" else ""}.json"
        return (Http.get(url) as J).objs("metas").filter { it.str("id")?.startsWith("tt") == true }.map { if (it.str("type") == null) it.with("type" to type) else it }
    }
}

/** Browse (BobTV's): Live TV first (channels, the guide, recordings), then the streaming services and every catalog. */
@Composable
fun BrowseScreen(nav: NavHostController) {
    val st by Store.state.collectAsStateWithLifecycle()
    val tv = LocalTv.current
    val start = if (tv) 16.dp else 16.dp
    var channels by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(st.sources) {
        val all = if (st.sources.isEmpty()) emptyList() else runCatching { ChannelCache.get() }.getOrDefault(emptyList())
        val recent = st.tv.strs("recent")
        channels = (recent.mapNotNull { r -> all.firstOrNull { it.str("id") == r } } + all).distinctBy { it.str("id") }.take(24)
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item { Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars)); PageTitle("Browse", Modifier.padding(start = start, top = if (tv) 20.dp else 12.dp, bottom = 4.dp)) }
        item {
            Row(Modifier.fillMaxWidth().padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                HomeTitle("Live TV", start, Modifier.weight(1f))
                if (st.sources.isNotEmpty()) MoreLink("All channels") { nav.navigate("live") }
            }
        }
        val ch = channels
        if (st.sources.isEmpty()) item { WideCard("Add your IPTV playlist", "Settings › IPTV playlists", Icons.Rounded.CalendarMonth, start) { nav.navigate("settings") } }
        else item {
            LazyRow(contentPadding = PaddingValues(start = start, end = 16.dp, top = 6.dp, bottom = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (ch == null) items(5) { Box(Modifier.width(116.dp).height(64.dp).clip(RoundedCornerShape(10.dp)).background(K.surface2)) }
                else items(ch, key = { it.str("id")!! }) { c -> ChannelTile(c) { nav.navigate(Routes.watch(c.str("id")!!, ALL)) } }
            }
        }
        if (st.sources.isNotEmpty()) {
            item { WideCard("TV guide", "What's on now and tonight", Icons.Rounded.CalendarMonth, start, top = 16.dp) { nav.navigate(Routes.guide(ALL)) } }
            item { WideCard("Recordings", "What you recorded, and what will be", Icons.Rounded.FiberManualRecord, start, top = 10.dp) { nav.navigate("recordings") } }
        }
        item { HomeTitle("Streaming services", start, Modifier.padding(top = 10.dp)) }
        Services.ALL.chunked(if (tv) 4 else 2).forEach { pair ->
            item(key = "svc" + pair.first().id) {
                Row(Modifier.padding(horizontal = start, vertical = 5.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    pair.forEach { s -> ServiceTile(s, Modifier.weight(1f)) { nav.navigate("service/${s.id}") } }
                    repeat((if (tv) 4 else 2) - pair.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
        item { HomeTitle("Catalogs", start, Modifier.padding(top = 10.dp)) }
        item { WideCard("Discover", "Every catalog of your addons, by genre", Icons.Rounded.Explore, start) { nav.navigate("discover") } }
    }
}

@Composable
private fun MoreLink(text: String, onClick: () -> Unit) {
    val i = rememberInteraction()
    Row(Modifier.padding(top = 18.dp).comesBack(i).focusRing(i, RoundedCornerShape(50)).clip(RoundedCornerShape(50)).clickable(interactionSource = i, indication = null, onClick = onClick).padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Text(text, color = Color(0xFFC3C7D3), fontSize = 13.sp, fontWeight = FontWeight.Medium)
        Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(16.dp), tint = Color(0xFFC3C7D3))
    }
}

@Composable
private fun ChannelTile(c: J, onClick: () -> Unit) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(10.dp)
    Column(Modifier.width(116.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().height(64.dp).comesBack(i).focusRing(i, shape).clip(shape).clickable(interactionSource = i, indication = null, onClick = onClick)) {
            StationLogo(c, Modifier.fillMaxSize(), field = true)
        }
        Text((c.str("name") ?: "").substringBefore(" ("), Modifier.padding(top = 6.dp), color = Color(0xFFC3C7D3), fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun WideCard(title: String, sub: String, icon: ImageVector, start: Dp, top: Dp = 6.dp, onClick: () -> Unit) {
    val i = rememberInteraction()
    val shape = RoundedCornerShape(14.dp)
    Row(
        Modifier.padding(start = start, end = 16.dp, top = top).fillMaxWidth().height(76.dp).comesBack(i).focusRing(i, shape, 1.02f).clip(shape)
            .background(Brush.horizontalGradient(listOf(Color(0xFF1B1D25), Color(0xFF23252F)))).clickable(interactionSource = i, indication = null, onClick = onClick).padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Text(sub, color = Color(0xFFC3C7D3), fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Icon(icon, null, Modifier.size(26.dp), tint = Color.White.copy(alpha = 0.45f))
    }
}

@Composable
private fun ServiceTile(s: Services.S, modifier: Modifier, onClick: () -> Unit) {
    val ctx = LocalContext.current
    val logo = remember(s.id) { runCatching { ctx.assets.open("networks/${s.id}.png").use { BitmapFactory.decodeStream(it) }.asImageBitmap() }.getOrNull() }
    val i = rememberInteraction()
    val shape = RoundedCornerShape(12.dp)
    Box(modifier.height(80.dp).comesBack(i).focusRing(i, shape).clip(shape).background(Brush.verticalGradient(listOf(s.top, s.bottom))).clickable(interactionSource = i, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center) {
        if (logo != null) Image(logo, s.name, Modifier.fillMaxWidth(0.72f).fillMaxHeight(0.56f), contentScale = ContentScale.Fit)
        else Text(s.name, color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
    }
}

/** One service: its series and movies, more as the grid is scrolled. */
@Composable
fun ServiceScreen(nav: NavHostController, id: String) {
    val s = Services.ALL.firstOrNull { it.id == id } ?: return
    var kind by remember { mutableIntStateOf(0) }
    val type = if (kind == 0) "series" else "movie"
    var metas by remember(kind) { mutableStateOf(listOf<J>()) }
    var more by remember(kind) { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    var trigger by remember { mutableIntStateOf(0) }
    LaunchedEffect(kind, trigger) {
        if (busy || !more) return@LaunchedEffect
        busy = true
        val got = runCatching { Services.titles(id, type, metas.size) }.getOrDefault(emptyList())
        val seen = metas.mapNotNull { it.str("id") }.toSet()
        val add = got.filter { it.str("id") !in seen }
        metas = metas + add
        more = add.isNotEmpty()
        busy = false
    }
    MetaGrid(nav, metas, onEnd = { trigger++ }) {
        Column {
            Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars))
            PageTitle(s.name, Modifier.padding(bottom = 12.dp))
            Box(Modifier.fillMaxWidth().padding(bottom = 8.dp), contentAlignment = Alignment.Center) { Segmented(listOf("Series", "Movies"), kind, { kind = it }) }
            if (busy && metas.isEmpty()) SkeletonRow(posterWidth())
        }
    }
}
