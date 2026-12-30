package com.kolnoa.app

import android.app.Application
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import com.kolnoa.app.data.Store
import com.kolnoa.app.data.Updater
import com.kolnoa.app.engine.Engine
import com.kolnoa.app.ui.KolnoaTheme
import com.kolnoa.app.ui.LocalTv
import com.kolnoa.app.ui.Root
import com.kolnoa.app.ui.isTv
import androidx.navigation.compose.composable

class KolnoaApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Engine.start(this)
        Store.init(this)
        Updater.init(this)
        com.kolnoa.app.ui.bob.Images.app = this
        RecordingService.watch(this)
    }
}

class MainActivity : ComponentActivity() {
    @androidx.annotation.OptIn(androidx.media3.common.util.UnstableApi::class)
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val tv = isTv(this)
        // Phone: the picture fills the screen by default, like BobTV (the Watch flight lands on exactly that)
        if (!tv && savedInstanceState == null) com.kolnoa.app.ui.screens.PlayerPrefs.resize = androidx.media3.ui.AspectRatioFrameLayout.RESIZE_MODE_ZOOM
        setContent {
            KolnoaTheme {
                CompositionLocalProvider(LocalTv provides tv) { Root() }
            }
        }
    }

    // The app went away: the live channel warmed at launch is given back to the provider (they allow 2 connections).
    override fun onStop() { super.onStop(); if (!isChangingConfigurations) com.kolnoa.app.ui.screens.LiveWarm.release() }
}

/**
 * Phone: the player a card's Watch opens, like BobTV's PlayerActivity. It is landscape from the start (manifest), so Android
 * turns only this new window (JUMPCUT): the page under it never turns or redraws turned, and the card's player, still
 * playing, is handed over through [com.kolnoa.app.ui.Handoff] with its very picture (no reload, no new surface). Back
 * simply closes it: the page is still upright, and the card comes back with the same player.
 */
class PlayerActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, false)
        window.attributes = window.attributes.apply {
            rotationAnimation = android.view.WindowManager.LayoutParams.ROTATION_ANIMATION_JUMPCUT
            if (android.os.Build.VERSION.SDK_INT >= 28) layoutInDisplayCutoutMode = android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        hideBars(this)
        val i = intent
        setContent {
            KolnoaTheme {
                CompositionLocalProvider(LocalTv provides false) {
                    val nav = androidx.navigation.compose.rememberNavController()
                    androidx.navigation.compose.NavHost(nav, "start", enterTransition = { androidx.compose.animation.EnterTransition.None }, exitTransition = { androidx.compose.animation.ExitTransition.None }) {
                        composable("start") {
                            com.kolnoa.app.ui.screens.PlayerScreen(nav, i.getStringExtra("type")!!, i.getStringExtra("id")!!, i.getStringExtra("video")!!, i.getDoubleExtra("t", -1.0).takeIf { it >= 0 }, i.getStringExtra("stream"))
                        }
                        com.kolnoa.app.ui.playerRoute(this, nav) // the next episode
                    }
                }
            }
        }
    }

    // Immersive the whole time: the bars Android brings back after a dialog or menu (focus back), a return from the
    // background (resume) or a swipe are hidden again. They come back with the page (MainActivity's window keeps its own).
    override fun onResume() { super.onResume(); hideBars(this) }
    override fun onWindowFocusChanged(hasFocus: Boolean) { super.onWindowFocusChanged(hasFocus); if (hasFocus) hideBars(this) }

    override fun finish() {
        super.finish()
        @Suppress("DEPRECATION") overridePendingTransition(0, 0)
    }

    companion object {
        /** Status and navigation bars (and the gesture pill) hidden; a swipe shows them for a moment. Also called before
         *  the window is attached (onCreate): posted once more so it applies to the attached window. */
        fun hideBars(a: android.app.Activity) {
            val hide = {
                androidx.core.view.WindowCompat.getInsetsController(a.window, a.window.decorView).run {
                    systemBarsBehavior = androidx.core.view.WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    hide(androidx.core.view.WindowInsetsCompat.Type.systemBars())
                }
            }
            hide()
            a.window.decorView.post(hide)
        }
        fun open(a: android.app.Activity, type: String, id: String, video: String, stream: String?) {
            a.startActivity(android.content.Intent(a, PlayerActivity::class.java).putExtra("type", type).putExtra("id", id).putExtra("video", video)
                .putExtra("stream", stream).addFlags(android.content.Intent.FLAG_ACTIVITY_NO_ANIMATION))
            @Suppress("DEPRECATION") a.overridePendingTransition(0, 0)
        }
    }
}
