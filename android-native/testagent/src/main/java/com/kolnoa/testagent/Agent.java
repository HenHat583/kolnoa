package com.kolnoa.testagent;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.Instrumentation;
import android.app.UiAutomation;
import android.graphics.Bitmap;
import android.graphics.Point;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.KeyCharacterMap;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;

/**
 * test/android.mjs's eyes and hands on the emulator. `uiautomator dump` starts a new process and a new accessibility
 * connection for every read and then waits for the screen to be quiet for a whole second (up to ten while a video or a
 * progress bar moves), so one read costs 2 s or more. This instrumentation keeps one UiAutomation connection open and
 * answers over a local socket (the suite reaches it through `adb forward`):
 *   GET /dump            the visible nodes of the window that takes the keys (a dialog is a window of its own), as
 *                        `uiautomator dump` reports them (text, description, focused, bounds clipped to the screen), as JSON
 *   GET /windows         the windows on screen (to see why a node is missing)
 *   GET /frame?s=4       the screen, every s-th pixel: 8-byte header (width, height, little-endian) + RGBA
 *   GET /shot            the screen as PNG (captured when the request arrives, then compressed)
 *   GET /key?k=DPAD_DOWN a key press, as `input keyevent` sends it
 *   GET /tap?x=..&y=..   a tap, as `input tap` sends it
 *   GET /ping
 * Start: adb shell am instrument -w -e port 7912 com.kolnoa.testagent/.Agent
 */
public class Agent extends Instrumentation {
    private UiAutomation ua;
    private int port;
    private WindowManager wm;
    private final Object lock = new Object();

    @Override
    public void onCreate(Bundle args) {
        super.onCreate(args);
        port = Integer.parseInt(args.getString("port", "7912"));
        start();
    }

    @Override
    public void onStart() {
        ua = getUiAutomation(UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
        AccessibilityServiceInfo info = ua.getServiceInfo();
        info.flags |= AccessibilityServiceInfo.FLAG_INCLUDE_NOT_IMPORTANT_VIEWS // like `uiautomator dump` (not --compressed)
                | AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS; // the windows list: a dialog is a window of its own
        ua.setServiceInfo(info);
        wm = (WindowManager) getContext().getSystemService("window");
        try (ServerSocket ss = new ServerSocket()) {
            ss.setReuseAddress(true);
            ss.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), port));
            for (;;) {
                Socket s = ss.accept();
                new Thread(() -> serve(s)).start();
            }
        } catch (IOException e) {
            Bundle b = new Bundle();
            b.putString("error", String.valueOf(e));
            finish(1, b);
        }
    }

    private void serve(Socket s) {
        try (Socket sock = s) {
            String line = readLine(sock.getInputStream());
            while (true) { String h = readLine(sock.getInputStream()); if (h == null || h.isEmpty()) break; }
            String target = line == null ? "/" : line.split(" ")[1];
            int q = target.indexOf('?');
            String path = q < 0 ? target : target.substring(0, q);
            Map<String, String> qs = new HashMap<>();
            if (q >= 0) for (String kv : target.substring(q + 1).split("&")) {
                int e = kv.indexOf('=');
                if (e > 0) qs.put(kv.substring(0, e), URLDecoder.decode(kv.substring(e + 1), "UTF-8"));
            }
            byte[] body;
            String type = "application/json";
            switch (path) {
                case "/dump": body = dump().getBytes(StandardCharsets.UTF_8); break;
                case "/frame": body = frame(Integer.parseInt(get(qs, "s", "1"))); type = "application/octet-stream"; break;
                case "/shot": body = shot(); type = "image/png"; break;
                case "/key": body = key(qs.get("k")).getBytes(StandardCharsets.UTF_8); break;
                case "/tap": body = tap(Float.parseFloat(qs.get("x")), Float.parseFloat(qs.get("y"))).getBytes(StandardCharsets.UTF_8); break;
                case "/windows": body = windows().getBytes(StandardCharsets.UTF_8); break;
                case "/ping": { Point p = size(); body = ("{\"w\":" + p.x + ",\"h\":" + p.y + "}").getBytes(StandardCharsets.UTF_8); break; }
                default: body = "{\"error\":\"unknown\"}".getBytes(StandardCharsets.UTF_8);
            }
            OutputStream out = sock.getOutputStream();
            out.write(("HTTP/1.1 200 OK\r\nContent-Type: " + type + "\r\nContent-Length: " + body.length + "\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.US_ASCII));
            out.write(body);
            out.flush();
        } catch (Throwable ignored) {
            // the suite sees a failed request and asks again
        }
    }

    private static String get(Map<String, String> m, String k, String d) { String v = m.get(k); return v == null ? d : v; }

    private static String readLine(InputStream in) throws IOException {
        StringBuilder sb = new StringBuilder();
        for (int c; (c = in.read()) != -1; ) {
            if (c == '\n') return sb.toString().replace("\r", "");
            sb.append((char) c);
        }
        return sb.length() == 0 ? null : sb.toString();
    }

    // ---- node tree (the same nodes and fields as `uiautomator dump`: visible children only, bounds clipped to the screen)
    /** The screen as it is turned now (a phone turns to landscape in the player). */
    private Point size() { Point p = new Point(); wm.getDefaultDisplay().getRealSize(p); return p; }

    private String dump() {
        AccessibilityNodeInfo root = null;
        synchronized (lock) {
            if (Build.VERSION.SDK_INT >= 34) ua.clearCache(); // every read is fresh, like a new `uiautomator dump`
            // The app window that has the keys: a dialog over the screen when one is open. The active window can lag
            // behind it (it follows the last accessibility event), which `uiautomator dump` hides by waiting a second first.
            AccessibilityWindowInfo pick = null;
            for (AccessibilityWindowInfo w : ua.getWindows()) {
                if (w.getType() != AccessibilityWindowInfo.TYPE_APPLICATION) continue;
                if (w.isFocused()) { pick = w; break; }
                if (pick == null && w.isActive()) pick = w;
            }
            if (pick != null) root = pick.getRoot();
            if (root == null) root = ua.getRootInActiveWindow();
        }
        if (root == null) return "null";
        Point p = size();
        StringBuilder sb = new StringBuilder("[");
        walk(root, sb, p.x, p.y);
        if (sb.charAt(sb.length() - 1) == ',') sb.setLength(sb.length() - 1);
        return sb.append(']').toString();
    }

    private void walk(AccessibilityNodeInfo n, StringBuilder sb, int width, int height) {
        Rect r = new Rect();
        n.getBoundsInScreen(r);
        if (!r.intersect(0, 0, width, height)) r.setEmpty();
        sb.append("{\"t\":").append(json(n.getText())).append(",\"d\":").append(json(n.getContentDescription()))
          .append(",\"f\":").append(n.isFocused()).append(",\"b\":[").append(r.left).append(',').append(r.top).append(',')
          .append(r.right).append(',').append(r.bottom).append("]},");
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo c = n.getChild(i);
            if (c != null && c.isVisibleToUser()) walk(c, sb, width, height);
        }
    }

    private String windows() {
        StringBuilder sb = new StringBuilder("[");
        synchronized (lock) {
            for (AccessibilityWindowInfo w : ua.getWindows()) {
                Rect r = new Rect();
                w.getBoundsInScreen(r);
                sb.append("{\"type\":").append(w.getType()).append(",\"title\":").append(json(w.getTitle())).append(",\"layer\":").append(w.getLayer())
                  .append(",\"active\":").append(w.isActive()).append(",\"focused\":").append(w.isFocused()).append(",\"b\":\"").append(r.toShortString()).append("\"},");
            }
        }
        if (sb.charAt(sb.length() - 1) == ',') sb.setLength(sb.length() - 1);
        return sb.append(']').toString();
    }

    private static String json(CharSequence cs) {
        if (cs == null) return "\"\"";
        StringBuilder sb = new StringBuilder("\"");
        for (int i = 0; i < cs.length(); i++) {
            char c = cs.charAt(i);
            if (c == '"' || c == '\\') sb.append('\\').append(c);
            else if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
            else sb.append(c);
        }
        return sb.append('"').toString();
    }

    // ---- pictures
    private Bitmap screen() {
        Bitmap b;
        synchronized (lock) { b = ua.takeScreenshot(); }
        if (b == null) throw new IllegalStateException("no screenshot");
        if (Build.VERSION.SDK_INT >= 26 && b.getConfig() == Bitmap.Config.HARDWARE) b = b.copy(Bitmap.Config.ARGB_8888, false);
        return b;
    }

    private byte[] frame(int s) {
        Bitmap b = screen();
        if (s > 1) b = Bitmap.createScaledBitmap(b, b.getWidth() / s, b.getHeight() / s, false); // nearest: every s-th pixel
        ByteBuffer buf = ByteBuffer.allocate(8 + b.getWidth() * b.getHeight() * 4).order(ByteOrder.LITTLE_ENDIAN);
        buf.putInt(b.getWidth()).putInt(b.getHeight());
        b.copyPixelsToBuffer(buf); // ARGB_8888 is R, G, B, A in memory: the same layout as `screencap`'s raw output
        return buf.array();
    }

    private byte[] shot() {
        Bitmap b = screen();
        ByteArrayOutputStream out = new ByteArrayOutputStream(1 << 20);
        b.compress(Bitmap.CompressFormat.PNG, 100, out);
        return out.toByteArray();
    }

    // ---- input, as `input keyevent` / `input tap` inject it
    private String key(String name) {
        int code = KeyEvent.keyCodeFromString(name.startsWith("KEYCODE_") ? name : "KEYCODE_" + name);
        if (code == KeyEvent.KEYCODE_UNKNOWN) return "{\"error\":\"unknown key\"}";
        long t = SystemClock.uptimeMillis();
        boolean ok = inject(new KeyEvent(t, t, KeyEvent.ACTION_DOWN, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD))
                && inject(new KeyEvent(t, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0, 0, KeyCharacterMap.VIRTUAL_KEYBOARD, 0, 0, InputDevice.SOURCE_KEYBOARD));
        return "{\"ok\":" + ok + "}";
    }

    private String tap(float x, float y) {
        long t = SystemClock.uptimeMillis();
        MotionEvent down = MotionEvent.obtain(t, t, MotionEvent.ACTION_DOWN, x, y, 0);
        down.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        MotionEvent up = MotionEvent.obtain(t, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x, y, 0);
        up.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        boolean ok = inject(down) && inject(up);
        down.recycle();
        up.recycle();
        return "{\"ok\":" + ok + "}";
    }

    private boolean inject(android.view.InputEvent e) {
        synchronized (lock) { return ua.injectInputEvent(e, true); }
    }
}
