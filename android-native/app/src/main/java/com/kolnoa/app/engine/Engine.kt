package com.kolnoa.app.engine

import android.content.Context
import android.content.res.AssetManager
import android.util.Log
import java.io.File
import kotlin.concurrent.thread

/**
 * The Kolnoa engine (server/ in the repo: addons proxying, IPTV, guide, time-shift buffer, recordings, torrents) is a
 * Node.js program. It runs inside this process on nodejs-mobile and serves http://127.0.0.1:8787; the UI talks to it
 * like any HTTP API. Started once per process from KolnoaApp.
 */
object Engine {
    const val BASE = "http://127.0.0.1:8787"
    @Volatile private var started = false

    private external fun runNode(args: Array<String>, vars: Array<String>): Int

    fun start(ctx: Context) {
        if (started) return
        started = true
        thread(name = "kolnoa-engine", isDaemon = true) {
            try {
                val root = File(ctx.filesDir, "engine")
                val app = File(root, "app")
                val stamp = ctx.assets.open("nodejs/version.txt").bufferedReader().use { it.readText() }
                if (File(app, "version.txt").takeIf { it.exists() }?.readText() != stamp) {
                    app.deleteRecursively()
                    copy(ctx.assets, "nodejs", app)
                }
                val data = File(root, "data")
                // Data of the earlier (WebView) app: same package, so profiles, playlists and recordings carry over.
                val old = File(ctx.filesDir, "nodejs/data")
                if (!data.exists() && old.exists()) old.renameTo(data)
                data.mkdirs()
                System.loadLibrary("node")
                System.loadLibrary("engine")
                val code = runNode(arrayOf("node", File(app, "index.mjs").absolutePath), arrayOf("DATADIR", data.absolutePath, "KOLNOA_NO_REAL_SUBS", if (com.kolnoa.app.data.Addons.noRealSubs) "1" else "0"))
                Log.e("KolnoaEngine", "engine exited with $code")
            } catch (e: Throwable) {
                Log.e("KolnoaEngine", "engine failed to start", e)
            }
        }
    }

    private fun copy(assets: AssetManager, from: String, to: File) {
        val children = assets.list(from).orEmpty()
        if (children.isEmpty()) {
            to.parentFile?.mkdirs()
            assets.open(from).use { input -> to.outputStream().use { input.copyTo(it) } }
        } else {
            to.mkdirs()
            for (c in children) copy(assets, "$from/$c", File(to, c))
        }
    }
}
