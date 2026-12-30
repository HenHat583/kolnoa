package com.kolnoa.app.ui.screens

import android.content.Context
import android.net.ConnectivityManager
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.navigation.NavHostController
import coil3.compose.AsyncImage
import com.kolnoa.app.data.*
import com.kolnoa.app.ui.*
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Phone downloads: the title's meta for a player opened offline (no addon can answer then). */
object OfflineMeta { var meta: J? = null }

private fun metered(ctx: Context) = runCatching { ctx.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered }.getOrDefault(false)

/**
 * Download (phone): warns on mobile data, lists the title's sources (ranked like the player's) to pick one, then hands it
 * and the Hebrew subtitle (made by people, else the translate addon's, else the engine's translation of an English one)
 * to the engine, which downloads both.
 */
@Composable
fun DownloadButton(meta: J, type: String, videoId: String, label: String, icon: Boolean = false) {
    val ctx = LocalContext.current
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf<String?>(null) } // "data" (mobile data warning) / "sources" / "done"
    var sources by remember { mutableStateOf<List<J>?>(null) }
    fun findSources() {
        step = "sources"; sources = null
        scope.launch {
            val st = Store.s
            val got = mutableListOf<J>()
            Addons.all(st.addons, "stream", type, videoId) { a, res ->
                val o = st.addons.indexOf(a)
                res?.objs("streams")?.filter(::streamPlayable)?.forEachIndexed { i, s -> if (s.str("ytId") == null) got += s.with("_addonName" to a.name, "_o" to o, "_i" to i) }
            }
            sources = Store.rankStreams(got.sortedWith(compareBy({ it.int("_o") ?: 0 }, { it.int("_i") ?: 0 })), null)
        }
    }
    fun start(s: J) {
        step = "done"
        scope.launch {
            val st = Store.s
            val subs = mutableListOf<Triple<String, String, Boolean>>() // url, lang, from a translate addon
            Addons.all(st.addons, "subtitles", type, videoId, s.obj("behaviorHints")?.str("filename")?.let { mapOf("filename" to it) } ?: emptyMap()) { a, res ->
                val tr = Regex("translat", RegexOption.IGNORE_CASE).containsMatchIn(a.name)
                res?.objs("subtitles")?.forEach { x -> x.str("url")?.let { subs += Triple(it, if (tr) "heb" else x.str("lang") ?: "und", tr) } }
            }
            val want = st.settings.str("subtitlesLanguage")?.takeIf { it.isNotBlank() } ?: "heb"
            val sub = subs.firstOrNull { sameLang(it.second, want) && !it.third }?.let { it.first to it.second }
                ?: subs.firstOrNull { sameLang(it.second, "eng") && !it.third }?.takeIf { sameLang(want, "heb") }?.let { Store.translatedUrl(it.first, it.second, videoId, meta.str("name") ?: "") to "heb" }
                ?: subs.firstOrNull { sameLang(it.second, "eng") }?.let { it.first to it.second }
            val (url, headers) = streamUrl(s)
            runCatching {
                Store.download(mapOf(
                    "meta" to jsonOf("id" to meta.str("id"), "type" to meta.str("type"), "name" to meta.str("name"), "poster" to meta.str("poster"), "background" to backdropOf(meta), "logo" to meta.str("logo")),
                    "videoId" to videoId, "label" to label, "url" to url, "headers" to headers,
                    "sub" to sub?.let { jsonOf("url" to it.first, "lang" to it.second) },
                ))
            }.onFailure { android.widget.Toast.makeText(ctx, "Couldn't download: ${it.message}", android.widget.Toast.LENGTH_LONG).show() }
                .onSuccess { android.widget.Toast.makeText(ctx, "Downloading. It's in My List.", android.widget.Toast.LENGTH_SHORT).show() }
            DownloadWatch.kick(ctx)
        }
    }
    val go = { if (metered(ctx)) step = "data" else findSources() }
    if (icon) IconBtn(Icons.Rounded.Download, "Download $label", go, size = 34.dp, tint = K.dim)
    else KButton("Download", go, icon = Icons.Rounded.Download)
    when (step) {
        "data" -> PickerDialog("You're on mobile data", listOf("Videos are large: a film can be several GB." to listOf(
            TrackChoice("Download anyway", "", false, Icons.Rounded.Download) { findSources() },
            TrackChoice("Cancel", "", false) { step = null },
        ))) { if (step == "data") step = null }
        "sources" -> PickerDialog("Download which source?", listOf(
            null to (sources?.takeIf { it.isNotEmpty() }?.take(40)?.map { s ->
                TrackChoice(streamName(s), streamDetail(s) + if (s.str("infoHash") != null) " · torrent" else "", false) { start(s) }
            } ?: listOf(TrackChoice(if (sources == null) "Finding sources…" else "None of your addons has a source for this.", "", false) {})),
        )) { if (step == "sources") step = null }
    }
}

/** Keeps the app (and its engine) running in the background while something downloads: the recordings' service. */
object DownloadWatch {
    fun kick(ctx: Context) = com.kolnoa.app.RecordingService.poke(ctx.applicationContext)
}

private fun size(b: Long) = when { b >= 1L shl 30 -> String.format(java.util.Locale.US, "%.1f GB", b / 1073741824.0); b >= 1L shl 20 -> "${b shr 20} MB"; else -> "${b shr 10} KB" }

/** My List (phone): the downloads, with progress, pause / resume, delete, and Play (offline, with its subtitle). */
@Composable
fun DownloadsSection(nav: NavHostController) {
    val scope = rememberCoroutineScope()
    var list by remember { mutableStateOf<List<J>>(emptyList()) }
    LaunchedEffect(Unit) { while (true) { list = runCatching { Store.downloads() }.getOrDefault(list); delay(1000) } }
    if (list.isEmpty()) return
    SectionTitle("Downloads")
    Column(Modifier.padding(horizontal = 8.dp).padding(bottom = 14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        list.sortedByDescending { it.long("created") ?: 0 }.forEach { d ->
            val m = d.obj("meta") ?: return@forEach
            val id = d.str("id")!!
            val status = d.str("status")
            val done = d.long("done") ?: 0; val total = d.long("size") ?: 0
            fun act(a: String) = scope.launch { runCatching { Store.downloadAction(id, a) }; list = runCatching { Store.downloads() }.getOrDefault(list) }
            Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(K.surface).padding(8.dp), horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.width(54.dp).aspectRatio(2f / 3f).clip(RoundedCornerShape(6.dp)).background(K.surface2)) { m.str("poster")?.let { AsyncImage(it, null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop) } }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(m.str("name") ?: "", color = K.text, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    d.str("label")?.takeIf { it.isNotBlank() && it != m.str("name") }?.let { Text(it, color = K.muted, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
                    Text(when (status) {
                        "done" -> "Downloaded · ${size(total)}" + if (d.obj("sub")?.bool("saved") == true) " · subtitles" else ""
                        "paused" -> "Paused · ${if (total > 0) "${done * 100 / total}%" else size(done)}"
                        "error" -> "Stopped: ${d.str("error") ?: "error"} · retrying"
                        else -> (if (total > 0) "${done * 100 / total}% of ${size(total)}" else size(done)) + " · ${size(d.long("speed") ?: 0)}/s"
                    }, color = if (status == "error") K.muted else K.soft, fontSize = 12.sp, maxLines = 1)
                    if (status != "done" && total > 0) Progress(done.toFloat() / total, Modifier.fillMaxWidth())
                }
                if (status == "done") IconBtn(Icons.Rounded.PlayArrow, "Play", {
                    val sub = d.obj("sub")?.takeIf { it.bool("saved") }
                    val stream = jsonOf("url" to Store.downloadUrl(id), "name" to "Downloaded", "description" to (d.str("label") ?: ""),
                        "subtitles" to listOfNotNull(sub?.let { jsonOf("url" to Store.downloadUrl(id, true), "lang" to it.str("lang")) }))
                    OfflineMeta.meta = m
                    nav.navigate(Routes.player(m.str("type") ?: "movie", m.str("id")!!, d.str("videoId")!!, stream = b64(stream)))
                })
                else if (status == "paused" || status == "error") IconBtn(Icons.Rounded.Download, "Resume", { act("resume") })
                else IconBtn(Icons.Rounded.Pause, "Pause", { act("pause") })
                IconBtn(Icons.Rounded.Delete, "Delete", { act("delete") }, tint = K.dim)
            }
        }
    }
}
