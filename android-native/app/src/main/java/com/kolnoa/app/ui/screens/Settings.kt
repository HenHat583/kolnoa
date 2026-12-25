package com.kolnoa.app.ui.screens

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material.icons.automirrored.filled.*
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

private val LANGS = listOf("heb", "eng", "ara", "rus", "fre", "ger", "spa", "ita", "por", "tur", "pol", "ukr", "jpn", "kor", "chi")

@Composable
private fun Section(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp).clip(RoundedCornerShape(14.dp)).background(K.surface).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(title, fontWeight = FontWeight.Bold, fontSize = 18.sp, color = K.text)
        content()
    }
}

@Composable
private fun Status(msg: String?) { if (msg != null) Text(msg, color = if (msg.startsWith("✓")) K.accent2 else K.live, fontSize = 13.sp) }

@Composable
fun SettingsScreen() {
    val st by Store.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val pad = pagePadding()
    LazyColumn(Modifier.fillMaxSize(), contentPadding = pad) {
        item { Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars)); SectionTitle("Settings") }
        item {
            Section("Profile") {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(st.profile?.str("avatar") ?: "🙂", fontSize = 34.sp)
                    Text(st.profile?.str("name") ?: "", color = K.text, fontSize = 18.sp, modifier = Modifier.weight(1f))
                    KButton("Switch profile", { Store.leaveProfile() }, icon = Icons.Filled.People)
                }
            }
        }
        item { UpdateSection() }
        item { Account() }
        item { Playlists() }
        item {
            Section("Playback (this profile)") {
                Text("Subtitles language", color = K.muted)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(LANGS) { l -> Chip(langName(l), st.settings.str("subtitlesLanguage") == l, { scope.launch { Store.saveSettings(mapOf("subtitlesLanguage" to l)) } }) }
                }
                Text("Audio language", color = K.muted)
                LazyRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(LANGS) { l -> Chip(langName(l), st.settings.str("audioLanguage") == l, { scope.launch { Store.saveSettings(mapOf("audioLanguage" to l)) } }) }
                }
                Text("Subtitle size", color = K.muted)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(80, 100, 120, 150, 180).forEach { z -> Chip("$z%", (st.settings.int("subtitlesSize") ?: 100) == z, { scope.launch { Store.saveSettings(mapOf("subtitlesSize" to z)) } }) }
                }
                val auto = st.settings.str("autoplayNext") != "false"
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Play the next episode automatically", color = K.text, modifier = Modifier.weight(1f))
                    Switch(auto, { scope.launch { Store.saveSettings(mapOf("autoplayNext" to it)) } })
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Start on the last TV channel watched", color = K.text, modifier = Modifier.weight(1f))
                    Switch(st.settings.bool("startOnLive"), { scope.launch { Store.saveSettings(mapOf("startOnLive" to it)) } })
                }
            }
        }
        item { AddonsSection() }
    }
}

/** Updates come from the project's GitHub releases; the APK is checked against the release's checksums before Android installs it. */
@Composable
private fun UpdateSection() {
    val s by Updater.state.collectAsStateWithLifecycle()
    val auto by Updater.auto.collectAsStateWithLifecycle()
    val ctx = LocalContext.current
    Section("Updates") {
        Text("Kolnoa ${Updater.current}", color = K.muted)
        val info = when (val x = s) { is Updater.S.Available -> x.i; is Updater.S.Downloading -> x.i; is Updater.S.Ready -> x.i; else -> null }
        if (info != null) {
            Text("Version ${info.version} is available" + if (info.size > 0) " · ${info.size / 1_048_576} MB" else "", color = K.text, fontWeight = FontWeight.Bold)
            if (info.notes.isNotBlank()) Text(Updater.notesFor(info.notes, hebrewDevice()), color = K.muted, fontSize = 13.sp, maxLines = 8, overflow = TextOverflow.Ellipsis)
        }
        when (val x = s) {
            is Updater.S.UpToDate -> Text("✓ You're on the latest version.", color = K.accent2, fontSize = 13.sp)
            is Updater.S.Failed -> Text(x.msg, color = K.live, fontSize = 13.sp)
            is Updater.S.Downloading -> {
                LinearProgressIndicator(progress = { if (x.i.size > 0) (x.done.toFloat() / x.i.size).coerceIn(0f, 1f) else 0f }, Modifier.fillMaxWidth(), color = K.accent, trackColor = K.surface2)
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
            is Updater.S.Available -> Triple("Download", Icons.Filled.Download, { Updater.download() })
            is Updater.S.Downloading -> Triple("Downloading…", Icons.Filled.Download, {})
            is Updater.S.Ready -> Triple("Install", Icons.Filled.SystemUpdate, { Updater.install(ctx) })
            is Updater.S.Installing -> Triple("Installing…", Icons.Filled.SystemUpdate, {})
            is Updater.S.Checking -> Triple("Checking…", Icons.Filled.Refresh, {})
            else -> Triple("Check now", Icons.Filled.Refresh, { Updater.check() })
        }
        KButton(label, act, icon = icon, primary = s is Updater.S.Available || s is Updater.S.Ready)
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Check for updates automatically", color = K.text, modifier = Modifier.weight(1f))
            Switch(auto, { Updater.setAuto(it) })
        }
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
            if (runCatching { Store.linkPoll(code) }.getOrDefault(false)) { link = null; msg = "✓ Signed in — addons synced."; return@LaunchedEffect }
        }
        link = null; msg = "The sign-in code expired. Try again."
    }
    Section("Stremio account") {
        val acct = st.account
        if (acct != null) {
            Text("Signed in as ${acct.str("email") ?: "your Stremio account"}. Addons sync both ways.", color = K.text)
            acct.str("error")?.let { Text("Last sync failed: $it", color = K.live, fontSize = 13.sp) }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                KButton("Sync now", { scope.launch { runCatching { Store.sync() }.onSuccess { msg = "✓ Addons synced." }.onFailure { msg = it.message } } }, icon = Icons.Filled.Sync)
                KButton("Sign out", { scope.launch { runCatching { Store.logout() } } }, icon = Icons.AutoMirrored.Filled.Logout)
            }
        } else if (link == null) {
            Text("Sign in to bring your Stremio addons (with their settings) to every profile.", color = K.muted)
            KButton("Sign in with Stremio", {
                scope.launch {
                    runCatching { Store.linkCreate() }.onSuccess { l ->
                        link = l; msg = null
                        if (!tv) runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(l.str("link")))) }
                    }.onFailure { msg = it.message }
                }
            }, icon = Icons.AutoMirrored.Filled.Login, primary = true)
        } else {
            val l = link!!
            Row(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.CenterVertically) {
                AsyncImage(l.str("qrcode"), "QR code", Modifier.size(180.dp).clip(RoundedCornerShape(8.dp)).background(Color.White).padding(6.dp))
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(if (tv) "Scan the code with your phone, or open" else "Approve Kolnoa in the page that opened, or open", color = K.text)
                    Text(l.str("link")?.removePrefix("https://") ?: "", color = K.accent2, fontWeight = FontWeight.Bold, fontSize = 20.sp)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        CircularProgressIndicator(Modifier.size(18.dp), color = K.accent, strokeWidth = 2.dp)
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
    Section("IPTV playlists (all profiles)") {
        st.sources.forEach { src ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(src.str("name") ?: "", color = K.text, fontWeight = FontWeight.SemiBold)
                    val c = src.obj("counts")
                    Text(listOfNotNull("${c?.int("channels") ?: 0} channels", c?.int("movies")?.takeIf { it > 0 }?.let { "$it movies" }, c?.int("series")?.takeIf { it > 0 }?.let { "$it series" }).joinToString(" · "), color = K.muted, fontSize = 13.sp)
                    src.str("error")?.let { Text(it, color = K.live, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis) }
                }
                IconBtn(Icons.Filled.Refresh, "Refresh", { scope.launch { busy = true; msg = runCatching { Store.refreshSource(src.str("id")!!); "✓ Refreshed." }.getOrElse { it.message }; busy = false } })
                IconBtn(Icons.Filled.Delete, "Remove", { scope.launch { msg = runCatching { Store.removeSource(src.str("id")!!); "✓ Playlist removed." }.getOrElse { it.message } } })
            }
        }
        HorizontalDivider(color = K.line)
        Text("Add a playlist", color = K.text, fontWeight = FontWeight.SemiBold)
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
        OutlinedTextField(epg, { epg = it.trim() }, label = { Text("TV guide (XMLTV) URL — optional") }, singleLine = true, modifier = Modifier.fillMaxWidth(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri))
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
        }, icon = Icons.Filled.Add, primary = true)
        Status(msg)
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
    Section("Addons") {
        Text(if (st.account != null) "Installed on your Stremio account. Switching one off only affects this profile." else "Switching one off only affects this profile.", color = K.muted, fontSize = 13.sp)
        (st.serverAddons + st.builtin).forEach { a ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                val logo = a.manifest.str("logo")
                Box(Modifier.size(40.dp).clip(RoundedCornerShape(8.dp)).background(K.surface2)) { if (logo != null) AsyncImage(logo, null, Modifier.fillMaxSize()) }
                Column(Modifier.weight(1f)) {
                    Text(a.name, color = K.text, fontWeight = FontWeight.SemiBold, maxLines = 1)
                    a.manifest.str("description")?.let { Text(it, color = K.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                }
                Switch(a.transportUrl !in off, { on -> scope.launch { Store.setAddonEnabled(a.transportUrl, on) } })
                if (!a.builtin && a.flags?.bool("protected") != true) IconBtn(Icons.Filled.Delete, "Uninstall", { scope.launch { runCatching { Store.uninstallAddon(a.transportUrl) } } }, size = 38.dp)
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(url, { url = it }, label = { Text("Addon URL (…/manifest.json or stremio://)") }, singleLine = true, modifier = Modifier.weight(1f))
            KButton("Install", { scope.launch { msg = runCatching { Store.installAddon(url); url = ""; "✓ Installed." }.getOrElse { it.message } } }, primary = true)
        }
        Status(msg)
        KButton("Browse addons", { browse = true }, icon = Icons.Filled.Extension)
    }
    if (browse) AddonBrowser { browse = false }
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
        Column(Modifier.fillMaxWidth(0.92f).fillMaxHeight(0.9f).clip(RoundedCornerShape(16.dp)).background(K.surface).padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Addons", fontWeight = FontWeight.Bold, fontSize = 20.sp, color = K.text, modifier = Modifier.weight(1f))
                COLLECTIONS.forEachIndexed { i, (name, _) -> Chip(name, i == tab, { tab = i }) }
                IconBtn(Icons.Filled.Close, "Close", onDismiss)
            }
            OutlinedTextField(filter, { filter = it }, Modifier.fillMaxWidth(), placeholder = { Text("Filter…") }, singleLine = true)
            val shown = list?.filter { a -> filter.isBlank() || "${a.obj("manifest")?.str("name")} ${a.obj("manifest")?.str("description")}".contains(filter.trim(), ignoreCase = true) }
            when {
                error != null -> Text("Couldn't load the list: $error", color = K.live)
                shown == null -> Loading()
                else -> LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(shown, key = { it.str("transportUrl") ?: it.hashCode().toString() }) { a ->
                        val m = a.obj("manifest") ?: return@items
                        val t = a.str("transportUrl") ?: return@items
                        val needsSetup = m.obj("behaviorHints")?.bool("configurationRequired") == true
                        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(K.surface2).padding(10.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            Box(Modifier.size(44.dp).clip(RoundedCornerShape(8.dp)).background(K.bg)) { m.str("logo")?.let { AsyncImage(it, null, Modifier.fillMaxSize()) } }
                            Column(Modifier.weight(1f)) {
                                Text(m.str("name") ?: t, color = K.text, fontWeight = FontWeight.SemiBold, maxLines = 1)
                                Text(listOfNotNull(m.strs("types").joinToString(", ").ifBlank { null }, m.str("description")).joinToString(" · "), color = K.muted, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            }
                            when {
                                t in installed -> Text("Installed", color = K.accent2, fontSize = 13.sp)
                                needsSetup -> Text("Set up on stremio.com", color = K.muted, fontSize = 12.sp)
                                else -> KButton(if (busy == t) "Installing…" else "Install", {
                                    if (busy != null) return@KButton // not disabled: that would throw TV focus off the button
                                    busy = t
                                    scope.launch { runCatching { Store.installAddon(t) }; busy = null }
                                }, primary = true)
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
    LazyColumn(Modifier.fillMaxSize(), contentPadding = pagePadding(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        item { Spacer(Modifier.windowInsetsTopHeight(WindowInsets.statusBars)); SectionTitle("Recordings") }
        val l = list
        if (l == null) item { Loading() }
        else if (l.isEmpty()) item { Empty("No recordings yet", "Press ● on a channel or a programme in Live TV to record it.") }
        else items(l.sortedByDescending { it.long("start") ?: 0 }, key = { it.str("id")!! }) { r ->
            val status = r.str("status") ?: ""
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(K.surface).padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Column(Modifier.weight(1f)) {
                    Text(r.str("title") ?: "", color = K.text, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val s = r.long("start") ?: 0; val e = r.long("end") ?: 0
                    Text("${r.str("channel") ?: ""} · ${java.text.DateFormat.getDateInstance(java.text.DateFormat.SHORT).format(java.util.Date(s))} ${hm(s)}–${hm(e)}", color = K.muted, fontSize = 13.sp)
                    Text(when (status) { "recording" -> "● Recording"; "scheduled" -> "Scheduled"; "done" -> "Recorded"; else -> status.replaceFirstChar { it.uppercase() } } + (r.str("error")?.let { " · $it" } ?: ""),
                        color = if (status == "recording") K.live else K.muted, fontSize = 12.sp)
                }
                if (status == "recording" || status == "done" || (r.long("bytes") ?: 0) > 0) KButton("Play", {
                    val stream = jsonOf("url" to Store.recordingUrl(r.str("id")!!), "name" to r.str("title"))
                    nav.navigate(Routes.player("tv", "rec:${r.str("id")}", "rec:${r.str("id")}", 0.0, b64(stream)))
                }, icon = Icons.Filled.PlayArrow, primary = true)
                if (status == "recording") IconBtn(Icons.Filled.Stop, "Stop", { scope.launch { runCatching { Store.stopRecording(r.str("id")!!) }; refresh() } })
                IconBtn(Icons.Filled.Delete, if (status == "scheduled") "Cancel" else "Delete", { scope.launch { runCatching { Store.deleteRecording(r.str("id")!!) }; refresh() } })
            }
        }
    }
}
