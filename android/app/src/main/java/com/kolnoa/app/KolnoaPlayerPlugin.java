package com.kolnoa.app;

import android.app.Activity;
import android.app.UiModeManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.annotation.OptIn;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/**
 * Native video for the Kolnoa UI: a Media3 ExoPlayer surface placed *behind* the transparent WebView at the
 * rectangle the page reports (setRect). The page drives it (load/play/seek/tracks) and receives
 * "event" notifications: time, state, tracks, cues (subtitle text the page draws itself), size, error.
 */
@OptIn(markerClass = UnstableApi.class)
@CapacitorPlugin(name = "KolnoaPlayer")
public class KolnoaPlayerPlugin extends Plugin {
    private ExoPlayer player;
    private PlayerView view;
    private FrameLayout layer;
    private final Handler main = new Handler(Looper.getMainLooper());
    private int[] rect = {0, 0, 0, 0}; // last page rectangle (px), applied whenever the view exists
    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            if (player == null) return;
            emitTime();
            main.postDelayed(this, 250);
        }
    };

    // ---------- lifecycle

    private void ensurePlayer() {
        if (player != null) return;
        Activity act = getActivity();
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(act).setEnableDecoderFallback(true);
        player = new ExoPlayer.Builder(act, renderers).build();
        player.addListener(listener);

        WebView web = getBridge().getWebView();
        ViewGroup parent = (ViewGroup) web.getParent();
        layer = new FrameLayout(act);
        layer.setBackgroundColor(Color.TRANSPARENT);
        parent.addView(layer, 0, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        view = (PlayerView) android.view.LayoutInflater.from(act).inflate(R.layout.kolnoa_player, layer, false);
        if (view.getSubtitleView() != null) view.getSubtitleView().setVisibility(View.GONE); // the page renders cues
        view.setPlayer(player);
        layer.addView(view, new FrameLayout.LayoutParams(0, 0));
        applyRect();
        main.post(ticker);
    }

    private void release() {
        main.removeCallbacks(ticker);
        if (player != null) { player.removeListener(listener); player.release(); player = null; }
        if (layer != null) { ((ViewGroup) layer.getParent()).removeView(layer); layer = null; view = null; }
        getActivity().getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    @Override
    protected void handleOnDestroy() { main.post(this::release); }

    // ---------- methods

    @PluginMethod
    public void load(PluginCall call) {
        final String url = call.getString("url");
        final JSObject headers = call.getObject("headers", new JSObject());
        final double start = call.getDouble("start", 0.0);
        if (url == null) { call.reject("url required"); return; }
        main.post(() -> {
            ensurePlayer();
            Map<String, String> props = new HashMap<>();
            String ua = "VLC/3.0.20 LibVLC/3.0.20";
            for (Iterator<String> it = headers.keys(); it.hasNext(); ) {
                String k = it.next();
                String v = headers.optString(k, "");
                if (k.equalsIgnoreCase("user-agent")) ua = v; else props.put(k, v);
            }
            DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                    .setUserAgent(ua).setDefaultRequestProperties(props).setAllowCrossProtocolRedirects(true)
                    .setConnectTimeoutMs(15000).setReadTimeoutMs(30000);
            MediaItem.Builder item = new MediaItem.Builder().setUri(url);
            String lower = url.toLowerCase();
            if (lower.contains(".m3u8") || lower.contains("type=m3u8") || lower.contains("/dvr/")) item.setMimeType(MimeTypes.APPLICATION_M3U8);
            player.setMediaSource(new DefaultMediaSourceFactory(new DefaultDataSource.Factory(getContext(), http)).createMediaSource(item.build()), (long) (start * 1000));
            player.prepare();
            player.setPlayWhenReady(true);
            call.resolve();
        });
    }

    @PluginMethod public void play(PluginCall call) { main.post(() -> { if (player != null) player.play(); call.resolve(); }); }
    @PluginMethod public void pause(PluginCall call) { main.post(() -> { if (player != null) player.pause(); call.resolve(); }); }
    @PluginMethod public void stop(PluginCall call) { main.post(() -> { release(); call.resolve(); }); }

    @PluginMethod
    public void seek(PluginCall call) {
        final double t = call.getDouble("time", 0.0);
        main.post(() -> { if (player != null) player.seekTo((long) Math.max(0, t * 1000)); call.resolve(); });
    }

    @PluginMethod
    public void setVolume(PluginCall call) {
        final float v = call.getFloat("volume", 1f);
        main.post(() -> { if (player != null) player.setVolume(v); call.resolve(); });
    }

    @PluginMethod
    public void setRate(PluginCall call) {
        final float r = call.getFloat("rate", 1f);
        main.post(() -> { if (player != null) player.setPlaybackParameters(new PlaybackParameters(r)); call.resolve(); });
    }

    /** Positions the video surface at the page rectangle (CSS pixels). */
    @PluginMethod
    public void setRect(PluginCall call) {
        final float d = getContext().getResources().getDisplayMetrics().density;
        final int x = Math.round(call.getFloat("x", 0f) * d), y = Math.round(call.getFloat("y", 0f) * d);
        final int w = Math.round(call.getFloat("width", 0f) * d), h = Math.round(call.getFloat("height", 0f) * d);
        main.post(() -> {
            rect = new int[] {x, y, w, h};
            applyRect();
            call.resolve();
        });
    }

    private void applyRect() {
        if (view == null) return;
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(rect[2], rect[3]);
        lp.leftMargin = rect[0]; lp.topMargin = rect[1];
        view.setLayoutParams(lp);
    }

    /** type: "audio" | "text"; id: "group:track" or null to switch text off. */
    @PluginMethod
    public void selectTrack(PluginCall call) {
        final String type = call.getString("type", "text");
        final String id = call.getString("id");
        final int trackType = "audio".equals(type) ? C.TRACK_TYPE_AUDIO : C.TRACK_TYPE_TEXT;
        main.post(() -> {
            if (player == null) { call.resolve(); return; }
            TrackSelectionParameters.Builder p = player.getTrackSelectionParameters().buildUpon();
            if (id == null) {
                p.setTrackTypeDisabled(trackType, true);
            } else {
                String[] parts = id.split(":");
                List<Tracks.Group> groups = player.getCurrentTracks().getGroups();
                int g = Integer.parseInt(parts[0]), t = Integer.parseInt(parts[1]);
                if (g < groups.size()) {
                    p.setTrackTypeDisabled(trackType, false)
                     .setOverrideForType(new TrackSelectionOverride(groups.get(g).getMediaTrackGroup(), t));
                }
            }
            player.setTrackSelectionParameters(p.build());
            call.resolve();
        });
    }

    /** Full-screen playback on phones: hide system bars and prefer landscape; TVs ignore orientation. */
    @PluginMethod
    public void setFullscreen(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        main.post(() -> {
            Activity act = getActivity();
            WindowInsetsControllerCompat c = WindowCompat.getInsetsController(act.getWindow(), act.getWindow().getDecorView());
            if (on) {
                c.hide(WindowInsetsCompat.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                if (!isTv()) act.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
            } else {
                c.show(WindowInsetsCompat.Type.systemBars());
                act.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            }
            call.resolve();
        });
    }

    /** Keeps the app (and its engine) alive in the background while recordings are pending. */
    @PluginMethod
    public void keepAlive(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        Context ctx = getContext();
        Intent i = new Intent(ctx, RecordingService.class).putExtra("text", call.getString("text", "Recording"));
        try {
            if (on) {
                if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i); else ctx.startService(i);
            } else ctx.stopService(i);
            call.resolve();
        } catch (Exception e) {
            // Android 12+ refuses to start foreground services from the background; the page retries later.
            call.reject("keepAlive: " + e.getMessage());
        }
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject r = new JSObject();
        r.put("tv", isTv());
        r.put("flavor", BuildConfig.FLAVOR);
        r.put("version", BuildConfig.VERSION_NAME);
        call.resolve(r);
    }

    private boolean isTv() {
        UiModeManager ui = (UiModeManager) getContext().getSystemService(Context.UI_MODE_SERVICE);
        PackageManager pm = getContext().getPackageManager();
        return "tv".equals(BuildConfig.FLAVOR)
                || (ui != null && ui.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION)
                || pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK);
    }

    // ---------- events

    private void emit(JSObject data) { notifyListeners("event", data); }

    private void emitTime() {
        JSObject e = new JSObject();
        e.put("type", "time");
        long dur = player.getDuration();
        e.put("position", player.getCurrentPosition() / 1000.0);
        e.put("duration", dur == C.TIME_UNSET ? 0 : dur / 1000.0);
        e.put("live", player.isCurrentMediaItemLive());
        e.put("seekStart", 0);
        e.put("seekEnd", dur == C.TIME_UNSET ? 0 : dur / 1000.0);
        emit(e);
    }

    private void emitState() {
        JSObject e = new JSObject();
        e.put("type", "state");
        int s = player.getPlaybackState();
        e.put("playing", player.getPlayWhenReady());
        e.put("buffering", s == Player.STATE_BUFFERING);
        e.put("ready", s == Player.STATE_READY);
        e.put("ended", s == Player.STATE_ENDED);
        emit(e);
    }

    private final Player.Listener listener = new Player.Listener() {
        @Override public void onPlaybackStateChanged(int state) { emitState(); }

        @Override public void onPlayWhenReadyChanged(boolean playWhenReady, int reason) {
            emitState();
            if (playWhenReady) getActivity().getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }

        @Override public void onTracksChanged(Tracks tracks) {
            JSArray audio = new JSArray(), text = new JSArray();
            List<Tracks.Group> groups = tracks.getGroups();
            for (int g = 0; g < groups.size(); g++) {
                Tracks.Group group = groups.get(g);
                int type = group.getType();
                if (type != C.TRACK_TYPE_AUDIO && type != C.TRACK_TYPE_TEXT) continue;
                for (int t = 0; t < group.length; t++) {
                    if (!group.isTrackSupported(t)) continue;
                    Format f = group.getTrackFormat(t);
                    JSObject o = new JSObject();
                    o.put("id", g + ":" + t);
                    o.put("lang", f.language == null ? "" : f.language);
                    o.put("label", f.label == null ? "" : f.label);
                    o.put("selected", group.isTrackSelected(t));
                    String mime = f.sampleMimeType == null ? "" : f.sampleMimeType;
                    o.put("codec", mime.replaceFirst("^(audio|text|application)/", ""));
                    if (type == C.TRACK_TYPE_AUDIO) { o.put("channels", f.channelCount); audio.put(o); }
                    else { o.put("kind", mime.contains("cea") ? "cc" : "subtitles"); text.put(o); }
                }
            }
            JSObject e = new JSObject();
            e.put("type", "tracks");
            e.put("audio", audio);
            e.put("text", text);
            emit(e);
        }

        @Override public void onCues(CueGroup cueGroup) {
            JSArray lines = new JSArray();
            for (Cue c : cueGroup.cues) if (c.text != null) lines.put(c.text.toString());
            JSObject e = new JSObject();
            e.put("type", "cues");
            e.put("text", lines);
            emit(e);
        }

        @Override public void onVideoSizeChanged(VideoSize size) {
            JSObject e = new JSObject();
            e.put("type", "size");
            e.put("width", size.width);
            e.put("height", size.height);
            emit(e);
        }

        @Override public void onPlayerError(PlaybackException error) {
            JSObject e = new JSObject();
            e.put("type", "error");
            e.put("message", error.getErrorCodeName() + (error.getMessage() != null ? ": " + error.getMessage() : ""));
            emit(e);
        }
    };
}
