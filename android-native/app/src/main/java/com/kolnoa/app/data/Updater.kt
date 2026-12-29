package com.kolnoa.app.data

import android.app.PendingIntent
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.SharedPreferences
import android.content.pm.PackageInstaller
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.kolnoa.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.security.MessageDigest

/**
 * In-app updates: finds the latest GitHub release, downloads the APK for this flavour (TV / phone), checks it against the
 * release's SHA256SUMS.txt and hands it to the system installer. Android itself only accepts it if it is signed with the
 * same key as the installed app. Release contract: tag vX.Y.Z, assets Kolnoa-TV-X.Y.Z.apk / Kolnoa-Mobile-X.Y.Z.apk + SHA256SUMS.txt.
 */
object Updater {
    private const val API = "https://api.github.com/repos/HenHat583/kolnoa/releases/latest"
    private const val ACTION = "com.kolnoa.app.UPDATE_RESULT"
    private const val RECHECK_MS = 6 * 3600_000L

    data class Info(val version: String, val notes: String, val size: Long, val apk: String, val apkUrl: String, val sumsUrl: String)

    sealed interface S {
        data object Idle : S
        data object Checking : S
        data object UpToDate : S
        data class Available(val i: Info) : S
        data class Downloading(val i: Info, val done: Long) : S
        data class Ready(val i: Info, val file: File, val needsPermission: Boolean = false) : S
        data object Installing : S
        data class Failed(val msg: String) : S
    }

    private val _s = MutableStateFlow<S>(S.Idle)
    val state: StateFlow<S> = _s.asStateFlow()
    private val _auto = MutableStateFlow(true)
    val auto: StateFlow<Boolean> = _auto.asStateFlow()

    val current: String = BuildConfig.VERSION_NAME.substringBefore('-')
    private val tv = BuildConfig.FLAVOR == "tv"
    private lateinit var app: Context
    private lateinit var prefs: SharedPreferences

    fun init(ctx: Context) {
        app = ctx.applicationContext
        prefs = app.getSharedPreferences("kolnoa_update", Context.MODE_PRIVATE)
        _auto.value = prefs.getBoolean("auto", true)
        File(app.cacheDir, "update").deleteRecursively() // a half-finished download from last time
        // A quiet look shortly after start. "Up to date" is trusted for 6 hours; a found update is looked up again on every
        // start (nothing about it is kept), so the pop-up can offer it again.
        Store.scope.launch {
            delay(4_000)
            if (_auto.value) check(autoDownload = true) // on every start: found -> downloaded quietly -> the install pops up
        }
    }

    fun setAuto(on: Boolean) { _auto.value = on; prefs.edit().putBoolean("auto", on).apply() }

    // ---- the pop-up on start: "Close" hides it until a newer version, "Later" for a day.
    fun popupWanted(v: String) = prefs.getString("dismissed", null) != v && System.currentTimeMillis() > prefs.getLong("snoozeUntil", 0)
    fun dismiss(v: String) = prefs.edit().putString("dismissed", v).apply()
    fun snooze() = prefs.edit().putLong("snoozeUntil", System.currentTimeMillis() + 24 * 3600_000L).apply()
    /** Release notes are written in Hebrew and English: the lines in the device's language (all of them if none match). */
    fun notesFor(notes: String, hebrew: Boolean) =
        notes.lines().filter { HEB.containsMatchIn(it) == hebrew }.joinToString("\n").ifBlank { notes }
    private val HEB = Regex("[\\u0590-\\u05FF]")
    // Debug builds only: the end-to-end test points the updater at its fake release feed (written with `run-as`).
    private fun api() = if (BuildConfig.DEBUG) File(app.filesDir, "update-api").takeIf { it.exists() }?.readText()?.trim()?.ifBlank { null } ?: API else API

    private fun parts(v: String) = Regex("(\\d+)\\.(\\d+)\\.(\\d+)").find(v)?.groupValues?.drop(1)?.map { it.toInt() }
    fun isNewer(a: String, b: String): Boolean {
        val x = parts(a) ?: return false
        val y = parts(b) ?: return false
        for (i in 0..2) if (x[i] != y[i]) return x[i] > y[i]
        return false
    }

    fun check(autoDownload: Boolean = false) {
        if (_s.value.let { it is S.Checking || it is S.Downloading || it is S.Ready || it is S.Installing }) return
        _s.value = S.Checking
        Store.scope.launch {
            _s.value = runCatching {
                val rel = try { Http.getObj(api()) } catch (e: HttpError) {
                    // The API allows 60 calls an hour per IP, and a shared phone-carrier IP runs out of them. The website
                    // has no such limit: /releases/latest redirects to /tag/vX.Y.Z, and the assets have fixed URLs.
                    if (e.status != 403 && e.status != 429) throw e
                    return@runCatching fromWebsite()
                }
                val v = parts(rel.str("tag_name") ?: "")?.joinToString(".") ?: error("Unreadable release")
                if (!isNewer(v, current)) { prefs.edit().putLong("last", System.currentTimeMillis()).apply(); return@runCatching S.UpToDate }
                val name = "Kolnoa-${if (tv) "TV" else "Mobile"}-$v.apk"
                val assets = rel.objs("assets")
                val apk = assets.firstOrNull { it.str("name") == name }
                val sums = assets.firstOrNull { it.str("name") == "SHA256SUMS.txt" }
                if (apk == null || sums == null) error("Version $v is out, but its Android file isn't published yet. Try again later.")
                S.Available(Info(v, cleanNotes(rel.str("body") ?: ""), apk.long("size") ?: 0, name, apk.str("browser_download_url")!!, sums.str("browser_download_url")!!))
            }.getOrElse { S.Failed(if (it is HttpError) "Couldn't check for updates (${it.status})." else "Couldn't check for updates: ${it.message}") }
            if (autoDownload && _s.value is S.Available && popupWanted((_s.value as S.Available).i.version)) download()
        }
    }

    private suspend fun fromWebsite(): S = withContext(Dispatchers.IO) {
        val web = "https://github.com/HenHat583/kolnoa/releases"
        val tag = Http.client.newCall(Request.Builder().url("$web/latest").head().build()).execute().use { it.request.url.pathSegments.last() }
        val v = parts(tag)?.joinToString(".") ?: error("Unreadable release")
        if (!isNewer(v, current)) { prefs.edit().putLong("last", System.currentTimeMillis()).apply(); return@withContext S.UpToDate }
        val name = "Kolnoa-${if (tv) "TV" else "Mobile"}-$v.apk"
        S.Available(Info(v, "", 0, name, "$web/download/$tag/$name", "$web/download/$tag/SHA256SUMS.txt"))
    }

    private fun cleanNotes(s: String) = s.replace(Regex("[#*`]"), "").lines().map { it.trim() }.filter { it.isNotEmpty() }.take(30).joinToString("\n")

    fun download() {
        val i = (_s.value as? S.Available)?.i ?: return
        _s.value = S.Downloading(i, 0)
        Store.scope.launch(Dispatchers.IO) {
            _s.value = runCatching {
                val dir = File(app.cacheDir, "update").apply { deleteRecursively(); mkdirs() }
                val sums = Http.client.newCall(Request.Builder().url(i.sumsUrl).build()).execute().use { it.body?.string().orEmpty() }
                val want = Regex("(?im)^([0-9a-f]{64})\\s+\\*?${Regex.escape(i.apk)}\\s*$").find(sums)?.groupValues?.get(1)?.lowercase()
                    ?: error("The release has no checksum for this file")
                val file = File(dir, i.apk)
                val md = MessageDigest.getInstance("SHA-256")
                Http.client.newCall(Request.Builder().url(i.apkUrl).build()).execute().use { r ->
                    if (!r.isSuccessful) error("Download failed (${r.code})")
                    r.body!!.byteStream().use { inp ->
                        file.outputStream().use { out ->
                            val buf = ByteArray(64 * 1024)
                            var done = 0L; var shown = 0L
                            while (true) {
                                val n = inp.read(buf)
                                if (n < 0) break
                                out.write(buf, 0, n); md.update(buf, 0, n); done += n
                                if (done - shown > 256 * 1024) { _s.value = S.Downloading(i, done); shown = done }
                            }
                        }
                    }
                }
                if (md.digest().joinToString("") { "%02x".format(it) } != want) { dir.deleteRecursively(); error("The download is corrupt (checksum mismatch). Try again.") }
                S.Ready(i, file)
            }.getOrElse { S.Failed(it.message ?: "Download failed") }
        }
    }

    /** Hands the verified APK to the system installer. Kolnoa closes when the update is applied; open it again after. */
    fun install(ctx: Context) {
        val ready = _s.value as? S.Ready ?: return
        if (Build.VERSION.SDK_INT >= 26 && !app.packageManager.canRequestPackageInstalls()) {
            // Allowed once per app, in the system settings.
            _s.value = ready.copy(needsPermission = true)
            try {
                ctx.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: ActivityNotFoundException) {
                _s.value = S.Failed("Allow Kolnoa to install apps (Settings → Apps → Special access → Install unknown apps), then try again.")
            }
            return
        }
        runCatching {
            val pi = app.packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            val id = pi.createSession(params)
            pi.openSession(id).use { session ->
                ready.file.inputStream().use { inp -> session.openWrite("kolnoa.apk", 0, ready.file.length()).use { out -> inp.copyTo(out); session.fsync(out) } }
                ContextCompat.registerReceiver(app, receiver(ready), IntentFilter(ACTION), ContextCompat.RECEIVER_NOT_EXPORTED)
                val pending = PendingIntent.getBroadcast(app, id, Intent(ACTION).setPackage(app.packageName), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE)
                session.commit(pending.intentSender)
            }
            _s.value = S.Installing
        }.onFailure { _s.value = S.Failed("Couldn't start the install: ${it.message}") }
    }

    private fun receiver(ready: S.Ready) = object : BroadcastReceiver() {
        override fun onReceive(c: Context, i: Intent) {
            when (val status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, -1)) {
                PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                    @Suppress("DEPRECATION")
                    val confirm = if (Build.VERSION.SDK_INT >= 33) i.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else i.getParcelableExtra(Intent.EXTRA_INTENT)
                    confirm?.let { c.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                }
                PackageInstaller.STATUS_SUCCESS -> runCatching { c.unregisterReceiver(this) } // the new version replaces this process
                else -> {
                    runCatching { c.unregisterReceiver(this) }
                    // Declined in the system dialog: offer the install again; anything else is an error.
                    _s.value = if (status == PackageInstaller.STATUS_FAILURE_ABORTED) ready.copy(needsPermission = false)
                    else S.Failed(i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "The install failed")
                }
            }
        }
    }
}
