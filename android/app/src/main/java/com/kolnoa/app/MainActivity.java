package com.kolnoa.app;

import android.graphics.Color;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(KolnoaPlayerPlugin.class);
        super.onCreate(savedInstanceState);
        // The page is transparent where video plays: the native surface sits behind the WebView,
        // and the window background (same colour as the UI) shows everywhere else.
        getWindow().getDecorView().setBackgroundColor(0xFF0C0B14);
        getBridge().getWebView().setBackgroundColor(Color.TRANSPARENT);
    }
}
