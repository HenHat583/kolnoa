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
