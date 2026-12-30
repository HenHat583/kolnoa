package com.kolnoa.app.ui.screens

import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.rounded.Check
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material.icons.automirrored.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.foundation.focusable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.ui.input.key.*
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity

private val LANGS = listOf("heb", "eng", "ara", "rus", "fre", "ger", "spa", "ita", "por", "tur", "pol", "ukr", "jpn", "kor", "chi")

/** A part of the settings: its name, then its lines, on the page itself. */
@Composable
private fun Section(title: String, note: String? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.widthIn(max = 640.dp).fillMaxWidth().padding(top = 14.dp, bottom = 26.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Column {
            Text(title, fontWeight = FontWeight.SemiBold, fontSize = 20.sp, letterSpacing = (-0.2).sp, color = K.text)
            if (note != null) Text(note, Modifier.padding(top = 3.dp), color = K.dim, fontSize = 14.sp, lineHeight = 19.sp)
        }
        content()
    }
}

/** What an action came to; the ones that went well start with a check. */
@Composable
private fun Status(msg: String?) {
    if (msg == null) return
    val ok = msg.startsWith("✓")
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
        if (ok) Icon(Icons.Rounded.Check, null, Modifier.size(18.dp), tint = K.ok)
        Text(msg.removePrefix("✓ "), color = if (ok) K.ok else K.danger, fontSize = 14.sp, lineHeight = 19.sp)
    }
}
@Composable
private fun Label(text: String) = Text(text, Modifier.padding(top = 4.dp), color = K.muted, fontSize = 14.sp)

/** BobTV's lists, by index (Settings saves the index). Position: how far from the bottom, a fraction of the picture. */
val SUB_SIZES = listOf("Small" to 80, "Medium" to 100, "Large" to 125, "Extra large" to 150)
val SUB_POSITIONS = listOf("Bottom" to 0.035f, "Low" to 0.06f, "Raised" to 0.10f, "High" to 0.15f, "Highest" to 0.21f)
val SUB_STYLES = listOf("Outline", "Shadow", "Box")
fun subSizeIndex(settings: J): Int { val z = settings.int("subtitlesSize") ?: 100; return SUB_SIZES.indices.minBy { kotlin.math.abs(SUB_SIZES[it].second - z) } }
fun subPosIndex(settings: J) = (settings.int("subtitlesPosition") ?: 1).coerceIn(0, SUB_POSITIONS.size - 1)
fun subStyleIndex(settings: J) = (settings.int("subtitlesStyle") ?: 0).coerceIn(0, SUB_STYLES.size - 1)

/** BobTV's group name: small capitals over its lines. */
@Composable
private fun Group(title: String) = Text(title.uppercase(), Modifier.padding(start = 16.dp, top = 22.dp, bottom = 8.dp), color = Color(0xFF8C92A3), fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 1.6.sp)

/** BobTV's setting line: its name, then "‹ value ›". A tap goes to the next value (the left third: the one before); a remote's ← → too. */
@Composable
private fun Cycle(label: String, value: String, step: (Int) -> Unit) {
    val i = rememberInteraction()
    val focused by i.collectIsFocusedAsState()
    var w by remember { mutableIntStateOf(1) }
    Column {
        Row(
            Modifier.fillMaxWidth().height(48.dp).onSizeChanged { w = it.width }.background(if (focused) K.fill2 else Color.Transparent)
                .onPreviewKeyEvent { e -> if (e.type != KeyEventType.KeyDown) false else when (e.key) { Key.DirectionLeft -> { step(-1); true }; Key.DirectionRight, Key.DirectionCenter, Key.Enter -> { step(1); true }; else -> false } }
                .pointerInput(Unit) { detectTapGestures { o -> step(if (o.x < w / 3f) -1 else 1) } }
                .focusable(interactionSource = i).padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(label, Modifier.weight(1f), color = Color.White, fontSize = 15.sp)
            Text("‹  ", color = Color(0xFF8C92A3), fontSize = 14.sp)
            Text(value, color = Color(0xFFE6E8EE), fontSize = 14.sp, fontWeight = FontWeight.Medium)
            Text("  ›", color = Color(0xFF8C92A3), fontSize = 14.sp)
        }
        HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = Color(0x14FFFFFF))
    }
}

private fun <T> List<T>.cyc(at: Int, d: Int) = this[((at + d) % size + size) % size]

/** The subtitles as they will look, on a still of a title (BobTV's SubtitlePreview). */
@Composable
private fun SubtitlePreview(settings: J, art: String?) {
    BoxWithConstraints(Modifier.padding(horizontal = 16.dp, vertical = 10.dp).fillMaxWidth().aspectRatio(16f / 9f).clip(RoundedCornerShape(14.dp)).background(K.surface)) {
        if (art != null) AsyncImage(art, null, Modifier.fillMaxSize(), contentScale = androidx.compose.ui.layout.ContentScale.Crop)
        val scale = SUB_SIZES[subSizeIndex(settings)].second / 100f
        val size = with(LocalDensity.current) { (maxHeight * 0.0533f * 1.25f * scale).toSp() }
        val style = subStyleIndex(settings)
        val text = "I'll become the greatest\nhunter there ever was!"
        val base = androidx.compose.ui.text.TextStyle(fontSize = size, lineHeight = size * 1.2f, fontWeight = FontWeight.Medium, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
        Box(Modifier.align(Alignment.BottomCenter).padding(bottom = maxHeight * SUB_POSITIONS[subPosIndex(settings)].second)) {
            when (style) {
                0 -> { Text(text, style = base.copy(color = Color.Black, drawStyle = androidx.compose.ui.graphics.drawscope.Stroke(with(LocalDensity.current) { 3.dp.toPx() }, join = androidx.compose.ui.graphics.StrokeJoin.Round))); Text(text, style = base.copy(color = Color.White)) }
                1 -> Text(text, style = base.copy(color = Color.White, shadow = androidx.compose.ui.graphics.Shadow(Color.Black, androidx.compose.ui.geometry.Offset(3f, 3f), 6f)))
                else -> Text(text, Modifier.background(Color(0xB3000000)).padding(horizontal = 6.dp, vertical = 2.dp), style = base.copy(color = Color.White))
            }
        }
    }
}

@Composable
fun SettingsScreen() {
    val st by Store.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val pad = pagePadding()
    val set = { k: String, v: Any? -> scope.launch { Store.saveSettings(mapOf(k to v)) }; Unit }
    val s = st.settings
    val art = remember(st.library) { st.continueWatching.firstOrNull()?.let { backdropOf(jsonOf("id" to it.str("_id"))) } ?: "https://images.metahub.space/background/medium/tt0388629/img" }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 24.dp)) {
        item { Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars)); PageTitle("Settings", Modifier.padding(start = 16.dp, top = 12.dp, bottom = 4.dp)) }
        item {
            Column(Modifier.widthIn(max = 640.dp)) {
                Group("Playback")
                val audio = s.str("audioLanguage")?.takeIf { it.isNotBlank() && it != "und" } ?: ""
                val audios = listOf("") + LANGS
                Cycle("Audio", if (audio.isEmpty()) "Original" else langName(audio)) { set("audioLanguage", audios.cyc(audios.indexOf(audio).coerceAtLeast(0), it)) }
                val subs = s.str("subtitlesLanguage")?.takeIf { it.isNotBlank() } ?: "heb"
                Cycle("Subtitles", langName(subs)) { set("subtitlesLanguage", LANGS.cyc(LANGS.indexOf(subs).coerceAtLeast(0), it)) }
                val best = s.int("maxQuality") != 1080
                Cycle("Best quality mode", if (best) "On (4K)" else "Off (1080p)") { set("maxQuality", if (best) 1080 else 0) }
                val next = s.str("autoplayNext") != "false"
                Cycle("Next episode", if (next) "Automatic" else "Ask") { set("autoplayNext", !next) }
                Cycle("Auto skip intro", if (s.bool("autoSkipIntro")) "On" else "Off") { set("autoSkipIntro", !s.bool("autoSkipIntro")) }
                Cycle("Auto skip credits", if (s.bool("autoSkipCredits")) "On" else "Off") { set("autoSkipCredits", !s.bool("autoSkipCredits")) }
                Cycle("Open on", if (s.bool("startOnLive")) "Last channel" else "Home") { set("startOnLive", !s.bool("startOnLive")) }
                Group("Home")
                Cycle("Fourth tab", Cats.label(Cats.fourth(s))) { set("tab4", if (Cats.fourth(s) == "family") "anime" else "family") }
                Group("Subtitles")
                Cycle("Size", SUB_SIZES[subSizeIndex(s)].first) { set("subtitlesSize", SUB_SIZES.cyc(subSizeIndex(s), it).second) }
                Cycle("Position", SUB_POSITIONS[subPosIndex(s)].first) { set("subtitlesPosition", (subPosIndex(s) + it + SUB_POSITIONS.size) % SUB_POSITIONS.size) }
                Cycle("Style", SUB_STYLES[subStyleIndex(s)]) { set("subtitlesStyle", (subStyleIndex(s) + it + SUB_STYLES.size) % SUB_STYLES.size) }
                SubtitlePreview(s, art)
                Group("Account and sources")
            }
        }
        item {
            Column(Modifier.padding(horizontal = pad.calculateLeftPadding(androidx.compose.ui.unit.LayoutDirection.Ltr).coerceAtMost(16.dp))) {
                Section("Profile") {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(Modifier.size(52.dp).background(parseColor(st.profile?.str("color")), CircleShape), contentAlignment = Alignment.Center) { Text(st.profile?.str("avatar") ?: "🙂", fontSize = 25.sp) }
                        Text(st.profile?.str("name") ?: "", color = K.text, fontSize = 18.sp, fontWeight = FontWeight.Medium, modifier = Modifier.weight(1f))
                        KButton("Switch profile", { Store.leaveProfile() }, icon = Icons.Rounded.People)
                    }
                }
            }
        }
        item { Column(Modifier.padding(horizontal = 16.dp)) { UpdateSection() } }
        item { Column(Modifier.padding(horizontal = 16.dp)) { Account() } }
        item { Column(Modifier.padding(horizontal = 16.dp)) { Playlists() } }
        item { Column(Modifier.padding(horizontal = 16.dp)) { TranslationKeys() } }
        item { Column(Modifier.padding(horizontal = 16.dp)) { Translations() } }
        item { Column(Modifier.padding(horizontal = 16.dp)) { AddonsSection() } }
    }
}

/** Updates come from the project's GitHub releases; the APK is checked against the release's checksums before Android installs it. */
@Composable
private fun UpdateSection() {
    val s by Updater.state.collectAsStateWithLifecycle()
    val auto by Updater.auto.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    Section("Updates", "Kolnoa ${Updater.current}") {
        val info = when (val x = s) { is Updater.S.Available -> x.i; is Updater.S.Downloading -> x.i; is Updater.S.Ready -> x.i; else -> null }
        if (info != null) {
            Text("Version ${info.version} is available" + if (info.size > 0) " · ${info.size / 1_048_576} MB" else "", color = K.text, fontWeight = FontWeight.Medium, fontSize = 16.sp)
            if (info.notes.isNotBlank()) Text(Updater.notesFor(info.notes, hebrewDevice()), color = K.muted, fontSize = 14.sp, lineHeight = 20.sp, maxLines = 8, overflow = TextOverflow.Ellipsis)
        }
        when (val x = s) {
            is Updater.S.UpToDate -> Status("✓ You're on the latest version.")
            is Updater.S.Failed -> Status(x.msg)
            is Updater.S.Downloading -> {
                Progress(if (x.i.size > 0) x.done.toFloat() / x.i.size else 0f, Modifier.fillMaxWidth(), 4.dp)
                Text("Downloading… ${if (x.i.size > 0) x.done * 100 / x.i.size else 0}%", color = K.muted, fontSize = 13.sp)
            }
            is Updater.S.Ready -> Text(
                if (x.needsPermission) "Allow Kolnoa to install apps in the screen that opened, come back and press Install again." else "Downloaded and verified. Kolnoa closes while it updates; open it again afterwards.",
                color = K.muted, fontSize = 13.sp)
            is Updater.S.Installing -> Text("Installing… confirm in the system dialog if it asks.", color = K.muted, fontSize = 13.sp)
            else -> {}
        }
        // One button whose job follows the state (never removed or disabled): on TV a focused button that goes away
        // throws focus to the side menu, and the next OK press would leave Settings.
        val (label, icon, act) = when (s) {
            is Updater.S.Available -> Triple("Download", Icons.Rounded.Download, { Updater.download() })
            is Updater.S.Downloading -> Triple("Downloading…", Icons.Rounded.Download, {})
            is Updater.S.Ready -> Triple("Install", Icons.Rounded.SystemUpdate, { Updater.install(ctx) })
            is Updater.S.Installing -> Triple("Installing…", Icons.Rounded.SystemUpdate, {})
            is Updater.S.Checking -> Triple("Checking…", Icons.Rounded.Refresh, {})
            else -> Triple("Check now", Icons.Rounded.Refresh, { Updater.check() })
        }
        KButton(label, act, icon = icon, primary = s is Updater.S.Available || s is Updater.S.Ready)
        ToggleLine("Check for updates automatically", auto, { Updater.setAuto(it) })
    }
}

// Sign-in happens on stremio.com: a link code is approved in a browser (QR on TV) and the engine receives the session key.
@Composable
private fun Account() {
    val st by Store.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val ctx = LocalContext.current
    val tv = LocalTv.current
    var msg by remember { mutableStateOf<String?>(null) }
    var link by remember { mutableStateOf<J?>(null) }
    LaunchedEffect(link) {
        val code = link?.str("code") ?: return@LaunchedEffect
        val t0 = System.currentTimeMillis()
        while (isActive && System.currentTimeMillis() - t0 < 10 * 60_000) {
            delay(2500)
            if (runCatching { Store.linkPoll(code) }.getOrDefault(false)) { link = null; msg = "✓ Signed in, addons synced."; return@LaunchedEffect }
        }
        link = null; msg = "The sign-in code expired. Try again."
    }
    Section("Stremio account") {
        val acct = st.account
        if (acct != null) {
            Text("Signed in as ${acct.str("email") ?: "your Stremio account"}. Addons sync both ways.", color = K.soft, fontSize = 15.sp, lineHeight = 21.sp)
            acct.str("error")?.let { Status("Last sync failed: $it") }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KButton("Sync now", { scope.launch { runCatching { Store.sync() }.onSuccess { msg = "✓ Addons synced." }.onFailure { msg = it.message } } }, icon = Icons.Rounded.Sync)
                KButton("Sign out", { scope.launch { runCatching { Store.logout() } } }, icon = Icons.AutoMirrored.Rounded.Logout)
            }
        } else if (link == null) {
            Text("Sign in to bring your Stremio addons (with their settings) to every profile.", color = K.soft, fontSize = 15.sp, lineHeight = 21.sp)
            KButton("Sign in with Stremio", {
                scope.launch {
                    runCatching { Store.linkCreate() }.onSuccess { l ->
                        link = l; msg = null
                        if (!tv) runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(l.str("link")))) }
                    }.onFailure { msg = it.message }
                }
            }, icon = Icons.AutoMirrored.Rounded.Login, primary = true)
        } else {
            val l = link!!
            Row(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) {
                AsyncImage(l.str("qrcode"), "QR code", Modifier.size(180.dp).clip(RoundedCornerShape(16.dp)).background(Color.White).padding(10.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(if (tv) "Scan the code with your phone, or open" else "Approve Kolnoa in the page that opened, or open", color = K.text)
                    Text(l.str("link")?.removePrefix("https://") ?: "", color = K.text, fontWeight = FontWeight.SemiBold, fontSize = 22.sp)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CircularProgressIndicator(Modifier.size(18.dp), color = K.text, trackColor = K.fill2, strokeWidth = 2.dp)
                        Text("Waiting for approval…", color = K.muted)
                    }
                    KButton("Cancel", { link = null })
                }
            }
        }
        Status(msg)
    }
}

@Composable
private fun Playlists() {
    val st by Store.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var msg by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var type by remember { mutableStateOf("m3u") }
    var name by remember { mutableStateOf("") }
    var url by remember { mutableStateOf("") }
    var server by remember { mutableStateOf("") }
    var user by remember { mutableStateOf("") }
    var pass by remember { mutableStateOf("") }
    var epg by remember { mutableStateOf("") }
    Section("IPTV playlists", "Shared by every profile") {
        st.sources.forEach { src ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(src.str("name") ?: "", color = K.text, fontSize = 16.sp, fontWeight = FontWeight.Medium)
                    val c = src.obj("counts")
                    Text(listOfNotNull("${c?.int("channels") ?: 0} channels", c?.int("movies")?.takeIf { it > 0 }?.let { "$it movies" }, c?.int("series")?.takeIf { it > 0 }?.let { "$it series" }).joinToString(" · "), color = K.muted, fontSize = 13.sp)
                    src.str("error")?.let { Text(it, color = K.danger, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                }
                IconBtn(Icons.Rounded.Refresh, "Refresh", { scope.launch { busy = true; msg = runCatching { Store.refreshSource(src.str("id")!!); "✓ Refreshed." }.getOrElse { it.message }; busy = false } })
                IconBtn(Icons.Rounded.Delete, "Remove", { scope.launch { msg = runCatching { Store.removeSource(src.str("id")!!); "✓ Playlist removed." }.getOrElse { it.message } } })
            }
        }
        if (st.sources.isNotEmpty()) HorizontalDivider(Modifier.padding(vertical = 4.dp), color = K.line)
        Text("Add a playlist", color = K.text, fontSize = 16.sp, fontWeight = FontWeight.Medium)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Chip("M3U link", type == "m3u", { type = "m3u" })
            Chip("Xtream Codes", type == "xtream", { type = "xtream" })
        }
        OutlinedTextField(name, { name = it }, label = { Text("Name (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        if (type == "m3u") {
            OutlinedTextField(url, { url = it.trim() }, label = { Text("Playlist URL (http://…/playlist.m3u8)") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
        } else {
            OutlinedTextField(server, { server = it.trim() }, label = { Text("Server (http://host:port)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
            OutlinedTextField(user, { user = it.trim() }, label = { Text("Username") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(pass, { pass = it }, label = { Text("Password") }, singleLine = true, visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        }
        OutlinedTextField(epg, { epg = it.trim() }, label = { Text("TV guide (XMLTV) URL, optional") }, singleLine = true, modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
        // Never disabled while busy (presses are ignored instead): on TV a focused button that turns disabled throws
        // focus to the side menu, the next OK press leaves Settings, and the "added" message is never seen.
        KButton(if (busy) "Adding…" else "Add playlist", {
            if (busy) return@KButton
            val withScheme = { u: String -> if (u.isNotBlank() && !Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(u)) "http://$u" else u }
            val src = if (type == "m3u") mapOf("type" to "m3u", "name" to name.ifBlank { runCatching { Uri.parse(withScheme(url)).host }.getOrNull() ?: "Playlist" }, "url" to withScheme(url), "epgUrl" to epg)
            else mapOf("type" to "xtream", "name" to name.ifBlank { runCatching { Uri.parse(withScheme(server)).host }.getOrNull() ?: "Xtream" }, "server" to withScheme(server), "username" to user, "password" to pass, "epgUrl" to epg)
            scope.launch {
                busy = true
                msg = runCatching { Store.addSource(src); url = ""; server = ""; user = ""; pass = ""; name = ""; epg = ""; "✓ Playlist added." }.getOrElse { it.message }
                busy = false
            }
        }, icon = Icons.Rounded.Add, primary = true)
        Status(msg)
    }
}

/** What a key check came to (server/providers.js validate), as Status text: "✓ …" when it works. */
private fun keyStatus(v: J): String {
    val name = v.str("name")?.takeIf { it.isNotBlank() } ?: "Key"
    val model = v.str("model")?.takeIf { it.isNotBlank() }
    return when (v.str("status")) {
        "valid" -> "✓ Detected: $name${model?.let { " ($it)" } ?: ""}"
        "invalid" -> "Invalid key: not saved, not used."
        "quota" -> "$name: no quota or billing on this key. The free translator is used until it has quota."
        "model" -> "$name: the model $model isn't available for this key. Change model."
        "network" -> "Network error: the key couldn't be checked. It is tried when translating."
        "unchecked" -> "$name: not checked yet. Press Test."
        else -> "$name error${v.str("detail")?.takeIf { it.isNotBlank() }?.let { " ($it)" } ?: ""}. Test again later."
    }
}

/** The last 10 titles this device's engine translated, and by which engine (server/translate.js history). */
@Composable
private fun Translations() {
    var list by remember { mutableStateOf<List<J>>(emptyList()) }
    LaunchedEffect(Unit) { list = runCatching { (Http.get("${com.kolnoa.app.engine.Engine.BASE}/api/translate/history") as kotlinx.serialization.json.JsonArray).map { it as J } }.getOrDefault(emptyList()) }
    if (list.isEmpty()) return
    val fmt = remember { java.text.SimpleDateFormat("d/M HH:mm", java.util.Locale.getDefault()) }
    Section("Translations") {
        list.forEach { x ->
            val ep = Regex(":(\\d+):(\\d+)$").find(x.str("video") ?: "")?.let { " S${it.groupValues[1]}E${it.groupValues[2]}" } ?: ""
            Text("${x.str("title")?.ifBlank { null } ?: x.str("video") ?: ""}$ep · ${(x.str("label") ?: "").removePrefix("עברית · ")} · ${fmt.format(java.util.Date(x.long("at") ?: 0))}", color = K.text, fontSize = 14.sp)
        }
    }
}

/** Hebrew auto-translation in the engine (server/translate.js) by the viewer's own API keys: one field, the provider is
 *  told by the key and confirmed by one tiny real call. Keys stay in the engine; only their last 4 characters come back. */
@Composable
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
private fun TranslationKeys() {
    val st by Store.state.collectAsStateWithLifecycle()
    val t = st.server.obj("translate")
    val keys = t?.objs("keys").orEmpty()
    val free = t?.bool("free") == true
    val scope = rememberCoroutineScope()
    var key by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var adv by remember { mutableStateOf(false) }
    var baseUrl by remember { mutableStateOf("") }
    var customModel by remember { mutableStateOf("") }
    // Presses while busy are ignored, never disabled: on TV a disabled focused button throws focus out of Settings.
    fun act(block: suspend () -> String?) { if (!busy) scope.launch { busy = true; msg = null; msg = runCatching { block() }.getOrElse { it.message }; busy = false } }
    fun body() = if (adv && baseUrl.isNotBlank()) mapOf("key" to key, "provider" to "custom", "baseUrl" to baseUrl, "model" to customModel) else mapOf("key" to key)
    Section("Translation API key", "Titles with no Hebrew subtitles get them translated on every device. Paste a key from Google Gemini (free at aistudio.google.com), OpenAI, Anthropic, OpenRouter, Groq, xAI or DeepL: the provider is detected from the key. Several keys: the first that works is used, the others in order. Shared by every profile.") {
        OutlinedTextField(key, { key = it.trim() }, label = { Text("Paste an API key") }, singleLine = true,
            visualTransformation = PasswordVisualTransformation(), modifier = Modifier.fillMaxWidth())
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            KButton("Test", { if (key.isNotBlank()) act { keyStatus(Store.translateApi("POST", "/check", body())) } })
            KButton("Save", { if (key.isNotBlank()) act { Store.translateApi("POST", "/keys", body()).also { if (it.str("status") != "invalid" && it.str("provider") != null) key = "" }.let(::keyStatus) } }, primary = true)
        }
        if (busy) Text("Checking the key…", color = K.dim, fontSize = 14.sp)
        Status(msg)
        keys.forEachIndexed { n, k ->
            val id = k.str("id") ?: return@forEachIndexed
            val models = k.strs("models")
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text("${n + 1}. ${k.str("masked") ?: ""}", color = K.text, fontSize = 15.sp)
                Status(keyStatus(k))
                androidx.compose.foundation.layout.FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    // Change model: each press moves to the next model (one button, the same with a finger and a remote).
                    if (models.isNotEmpty()) KButton("Model: ${k.str("model")}", {
                        val next = models[(models.indexOf(k.str("model")) + 1) % models.size]
                        act { keyStatus(Store.translateApi("PUT", "/keys/$id", mapOf("model" to next))) }
                    })
                    KButton("Test", { act { keyStatus(Store.translateApi("POST", "/keys/$id/test")) } })
                    KButton("Remove", { act { Store.translateApi("DELETE", "/keys/$id"); "✓ Key removed." } })
                }
            }
        }
        // Translation quality (server/translate.js): Fast = the key's model; Best = the provider's strongest (Gemini Pro needs a
        // paid key: on a free one, Flash with more checking). One button that switches, the same with a finger and a remote.
        if (keys.isNotEmpty() && !free) {
            val best = t?.str("quality") == "best"
            KButton("Translation quality: ${if (best) "Best" else "Fast"}", { act { Store.translateApi("PUT", "", mapOf("quality" to if (best) "fast" else "best")); null } })
            Text(if (best) "Best: the provider's strongest model (Gemini Pro needs a paid key; a free key uses Flash). Slower." else "Fast: the key's model (Gemini 2.5 Flash), checked line by line.", color = K.dim, fontSize = 14.sp)
        }
        if (free || keys.none { it.str("status") !in setOf("invalid", "model") })
            Text(if (free) "Free translator (Google Translate, basic) chosen." else "No working key: the free translator (Google Translate, basic) is used.", color = K.dim, fontSize = 14.sp)
        KButton(if (adv) "Hide advanced" else "Advanced", { adv = !adv })
        if (adv) {
            Text("Custom (OpenAI-compatible): fill these, then paste its key above and Save.", color = K.dim, fontSize = 14.sp)
            OutlinedTextField(baseUrl, { baseUrl = it.trim() }, label = { Text("Base URL (https://…/v1)") }, singleLine = true, modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
            OutlinedTextField(customModel, { customModel = it.trim() }, label = { Text("Model") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            ToggleLine("Free only (Google Translate, basic)", free, { on -> act { Store.translateApi("PUT", "", mapOf("free" to on)); null } }, detail = "Ignore the keys")
        }
    }
}

@Composable
private fun AddonsSection() {
    val st by Store.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var url by remember { mutableStateOf("") }
    var msg by remember { mutableStateOf<String?>(null) }
    var browse by remember { mutableStateOf(false) }
    val off = st.settings.strs("disabledAddons").toSet()
    Section("Addons", if (st.account != null) "Installed on your Stremio account. Switching one off only affects this profile." else "Switching one off only affects this profile.") {
        (st.serverAddons + st.builtin).forEach { a ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                ToggleLine(a.name, a.transportUrl !in off, { on -> scope.launch { Store.setAddonEnabled(a.transportUrl, on) } }, Modifier.weight(1f), a.manifest.str("description")) { AddonLogo(a.manifest) }
                if (!a.builtin && a.flags?.bool("protected") != true) IconBtn(Icons.Rounded.Delete, "Uninstall", { scope.launch { runCatching { Store.uninstallAddon(a.transportUrl) } } }, size = 40.dp, tint = K.muted)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(url, { url = it }, label = { Text("Addon URL (…/manifest.json or stremio://)") }, singleLine = true, modifier = Modifier.weight(1f))
            KButton("Install", { scope.launch { msg = runCatching { Store.installAddon(url); url = ""; "✓ Installed." }.getOrElse { it.message } } }, primary = true)
        }
        Status(msg)
        KButton("Browse addons", { browse = true }, icon = Icons.Rounded.Extension)
    }
    if (browse) AddonBrowser { browse = false }
}

@Composable
private fun AddonLogo(manifest: J) = Box(Modifier.size(40.dp).clip(RoundedCornerShape(11.dp)).background(K.surface2), contentAlignment = Alignment.Center) {
    Icon(Icons.Rounded.Extension, null, Modifier.size(20.dp), tint = K.dim)
    manifest.str("logo")?.let { AsyncImage(it, null, Modifier.fillMaxSize()) }
}

private val COLLECTIONS = listOf("Official" to "https://api.strem.io/addonsofficialcollection.json", "Community" to "https://api.strem.io/addonscollection.json")

/** Stremio's addon catalogues (the same lists the desktop app shows), with one-press install. */
@Composable
private fun AddonBrowser(onDismiss: () -> Unit) {
    val st by Store.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var tab by remember { mutableIntStateOf(0) }
    var list by remember(tab) { mutableStateOf<List<J>?>(null) }
    var error by remember(tab) { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf<String?>(null) }
    var filter by remember { mutableStateOf("") }
    LaunchedEffect(tab) { runCatching { (Http.get(COLLECTIONS[tab].second) as JsonArray).map { it as J } }.onSuccess { list = it }.onFailure { error = it.message } }
    val installed = st.serverAddons.map { it.transportUrl }.toSet()
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(Modifier.widthIn(max = 860.dp).fillMaxWidth(0.92f).fillMaxHeight(0.9f).panel().padding(start = 22.dp, end = 22.dp, top = 22.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Addons", fontWeight = FontWeight.SemiBold, fontSize = 22.sp, color = K.text, modifier = Modifier.weight(1f))
                COLLECTIONS.forEachIndexed { i, (name, _) -> Chip(name, i == tab, { tab = i }) }
                IconBtn(Icons.Rounded.Close, "Close", onDismiss)
            }
            OutlinedTextField(filter, { filter = it }, Modifier.fillMaxWidth(), placeholder = { Text("Filter…") }, singleLine = true)
            val shown = list?.filter { a -> filter.isBlank() || "${a.obj("manifest")?.str("name")} ${a.obj("manifest")?.str("description")}".contains(filter.trim(), ignoreCase = true) }
            when {
                error != null -> Text("Couldn't load the list: $error", color = K.danger)
                shown == null -> Loading()
                else -> LazyColumn(contentPadding = PaddingValues(bottom = 22.dp)) {
                    items(shown, key = { it.str("transportUrl") ?: it.hashCode().toString() }) { a ->
                        val m = a.obj("manifest") ?: return@items
                        val t = a.str("transportUrl") ?: return@items
                        val needsSetup = m.obj("behaviorHints")?.bool("configurationRequired") == true
                        Row(Modifier.fillMaxWidth().padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                            AddonLogo(m)
                            Column(Modifier.weight(1f)) {
                                Text(m.str("name") ?: t, color = K.text, fontSize = 16.sp, fontWeight = FontWeight.Medium, maxLines = 1)
                                Text(listOfNotNull(m.strs("types").joinToString(", ").ifBlank { null }, m.str("description")).joinToString(" · "), color = K.muted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                            when {
                                t in installed -> Text("Installed", color = K.ok, fontSize = 14.sp)
                                needsSetup -> Text("Set up on stremio.com", color = K.muted, fontSize = 12.sp)
                                else -> KButton(if (busy == t) "Installing…" else "Install", {
                                    if (busy != null) return@KButton // not disabled: that would throw TV focus off the button
                                    busy = t
                                    scope.launch { runCatching { Store.installAddon(t) }; busy = null }
                                })
                            }
                        }
                    }
                }
            }
        }
    }
}

// ---------------------------------------------------------------- recordings
@Composable
fun RecordingsScreen(nav: NavHostController) {
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<J>?>(null) }
    LaunchedEffect(Unit) { while (isActive) { list = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(list ?: emptyList()); delay(5000) } }
    val refresh = { scope.launch { list = runCatching { Store.recordings().map { it as JsonObject } }.getOrDefault(list ?: emptyList()) } }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = pagePadding(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        item { Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars)); PageTitle("Recordings", Modifier.padding(bottom = 10.dp)) }
        val l = list
        if (l == null) item { Loading() }
        else if (l.isEmpty()) item { Empty("No recordings yet", "Press record on a channel, or pick a coming programme in the TV guide.") }
        else items(l.sortedByDescending { it.long("start") ?: 0 }, key = { it.str("id")!! }) { r ->
            val status = r.str("status") ?: ""
            Row(Modifier.widthIn(max = 860.dp).fillMaxWidth().padding(vertical = 12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(r.str("title") ?: "", color = K.text, fontSize = 17.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val s = r.long("start") ?: 0; val e = r.long("end") ?: 0
                    Text("${r.str("channel") ?: ""} · ${java.text.DateFormat.getDateInstance(java.text.DateFormat.SHORT).format(java.util.Date(s))} ${hm(s)}–${hm(e)}", color = K.muted, fontSize = 13.sp)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                    if (status == "recording") Box(Modifier.size(8.dp).background(K.live, CircleShape))
                    Text(when (status) { "recording" -> "Recording"; "scheduled" -> "Scheduled"; "done" -> "Recorded"; else -> status.replaceFirstChar { it.uppercase() } } + (r.str("error")?.let { " · $it" } ?: ""),
                        color = if (r.str("error") != null) K.danger else K.dim, fontSize = 13.sp)
                    }
                }
                if (status == "recording" || status == "done" || (r.long("bytes") ?: 0) > 0) KButton("Play", {
                    val stream = jsonOf("url" to Store.recordingUrl(r.str("id")!!), "name" to r.str("title"))
                    nav.navigate(Routes.player("tv", "rec:${r.str("id")}", "rec:${r.str("id")}", 0.0, b64(stream)))
                }, icon = Icons.Rounded.PlayArrow, primary = true)
                if (status == "recording") IconBtn(Icons.Rounded.Stop, "Stop", { scope.launch { runCatching { Store.stopRecording(r.str("id")!!) }; refresh() } })
                IconBtn(Icons.Rounded.Delete, if (status == "scheduled") "Cancel" else "Delete", { scope.launch { runCatching { Store.deleteRecording(r.str("id")!!) }; refresh() } })
            }
        }
    }
}
