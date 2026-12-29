package com.kolnoa.app.ui.bob

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Paint
import android.graphics.Typeface
import android.os.Handler
import android.os.Looper
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.util.LruCache
import coil3.imageLoader
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.network.httpHeaders
import coil3.toBitmap
import com.kolnoa.app.data.J
import com.kolnoa.app.data.long
import com.kolnoa.app.data.objs
import com.kolnoa.app.data.str
import java.util.concurrent.Executors

/** Wikimedia and some logo hosts turn away OkHttp's own user agent. */
val WEB_HEADERS = coil3.network.NetworkHeaders.Builder().set("User-Agent", "Kolnoa (media app)").build()

// Kolnoa's Live TV is drawn with BobTV's own code (github.com/BenYak1/BobTV, by the same author): the logo tiles, the guide and
// the player's panel. This file is what that code stands on in BobTV (Ui.kt, Images, core/Live, core/Guide), over Kolnoa's engine.

/** BobTV's design numbers: px of a 1920x1080 screen on a TV, half-dp on a phone. */
object UI {
    var scale = 1f
    fun init(c: Context, tv: Boolean) {
        val m = c.resources.displayMetrics
        scale = if (tv) maxOf(m.widthPixels, m.heightPixels) / 1920f else m.density * 0.5f
    }
    /** The 1920x1080 design fits inside the screen (the player, on any screen). */
    fun initFit(c: Context) {
        val m = c.resources.displayMetrics
        scale = minOf(maxOf(m.widthPixels, m.heightPixels) / 1920f, minOf(m.widthPixels, m.heightPixels) / 1080f)
    }
    fun px(v: Int): Int = Math.round(v * scale)
    fun pf(v: Number): Float = v.toFloat() * scale
}

object Theme {
    const val BG = 0xFF07080C.toInt()
    const val FG = 0xFFF4F5F8.toInt()
    const val FG2 = 0xFFE4E6EE.toInt()
    const val BODY = 0xFFC3C7D3.toInt()
    const val NAV = 0xFFA9AEBD.toInt()
    const val DIM = 0xFF8C92A3.toInt()
    const val GLOW = 0xFF17122B.toInt()
    const val CHROME_MID = 0xFFB9C0CA.toInt()
    const val CHROME_LO = 0xFF7F8792.toInt()
    const val GUIDE_BUTTON = 0xFF6B4DF0.toInt()
}

object Fonts {
    val sans: Typeface = Typeface.create("sans-serif", Typeface.NORMAL)
    val medium: Typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    val bold: Typeface = Typeface.create("sans-serif", Typeface.BOLD)
    val black: Typeface = Typeface.create("sans-serif-black", Typeface.NORMAL)
}

fun textPaint(size: Float, color: Int, face: Typeface, spacing: Float = 0f): TextPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).also {
    it.textSize = size; it.color = color; it.typeface = face; it.letterSpacing = spacing
}

/** Whether the first letter is Hebrew or Arabic (the text then runs from right to left). */
fun startsHebrew(s: String): Boolean = s.firstOrNull { it.isLetter() }?.let { it in '֐'..'ࣿ' } == true

/** A static layout limited to [maxLines], the last line ending with an ellipsis if needed. */
fun layoutText(text: String, paint: TextPaint, width: Int, maxLines: Int, spacingMult: Float = 1f): StaticLayout {
    val w = maxOf(width, 1)
    // (Hebrew starts at the right of its box by itself: here every text starts at the left, where its picture is)
    val side = if (startsHebrew(text)) Layout.Alignment.ALIGN_OPPOSITE else Layout.Alignment.ALIGN_NORMAL
    @Suppress("DEPRECATION") val first = StaticLayout(text, paint, w, side, spacingMult, 0f, false)
    if (first.lineCount <= maxLines) return first
    val lastStart = first.getLineStart(maxLines - 1)
    val tail = TextUtils.ellipsize(text.substring(lastStart), paint, w.toFloat(), TextUtils.TruncateAt.END).toString()
    @Suppress("DEPRECATION") return StaticLayout(text.substring(0, lastStart) + tail, paint, w, side, spacingMult, 0f, false)
}

/** Pictures for the drawn views: Coil fetches, made versions (a logo by itself) are kept in memory. */
object Images {
    lateinit var app: Context
    private val main = Handler(Looper.getMainLooper())
    private val work = Executors.newFixedThreadPool(2)
    private val made = LruCache<String, Bitmap>(160)

    fun load(url: String, px: Int, cb: (Bitmap?) -> Unit) {
        if (url.isEmpty()) { cb(null); return }
        val req = ImageRequest.Builder(app).data(url).size(maxOf(px, 1)).allowHardware(false).httpHeaders(com.kolnoa.app.ui.bob.WEB_HEADERS)
            .target(onSuccess = { img -> cb(img.toBitmap()) }, onError = { cb(null) }).build()
        app.imageLoader.enqueue(req)
    }

    /** [url] turned by [make] (off the screen's thread), kept under [kind]. */
    fun made(url: String, px: Int, kind: String, make: (Bitmap) -> Bitmap, cb: (Bitmap?) -> Unit) {
        val key = "$kind:$px:$url"
        made.get(key)?.let { cb(it); return }
        load(url, px) { b ->
            if (b == null) { cb(null); return@load }
            work.execute {
                val m = runCatching { make(b.copy(Bitmap.Config.ARGB_8888, false)) }.getOrDefault(b)
                made.put(key, m)
                main.post { cb(m) }
            }
        }
    }
}

/** BobTV's core.Live: a channel as the drawn views know it. */
object Live {
    class Channel(val id: String, val name: String, val logo: String, val group: String, val j: J)
    fun of(c: J) = Channel(c.str("id") ?: "", c.str("name") ?: "", c.str("logo") ?: "", c.str("group") ?: "", c)
}

/** BobTV's core.Guide, filled from Kolnoa's engine (Store.epg answers are given to [take]). */
object Guide {
    class Item(val from: Long, val to: Long, val title: String, val about: String, val pic: String, val wall: String?) {
        fun part(now: Long): Float = ((now - from).toFloat() / maxOf(1L, to - from)).coerceIn(0f, 1f)
    }

    @Volatile private var held: Map<String, List<Item>> = emptyMap()
    @Volatile private var lines: Map<String, String> = emptyMap()
    /** Goes up with every newer answer, so a page knows when to draw again. */
    @Volatile var version = 0; private set

    /** An engine answer for these channels (they replace what was known of them). */
    @Synchronized fun take(o: J?, ids: Collection<String>) {
        if (o == null) return
        val m = HashMap(held)
        for (id in ids) {
            val l = o.objs(id)
            m[id] = l.map { Item(it.long("s") ?: 0, it.long("e") ?: 0, it.str("t") ?: "", it.str("d") ?: "", it.str("p") ?: "", it.str("w")) }
                .filter { it.to > it.from }.sortedBy { it.from }
        }
        val ln = HashMap(lines)
        val got = (o["_lines"] as? kotlinx.serialization.json.JsonObject)
        for (id in ids) got?.str(id)?.let { ln[id] = it } ?: ln.remove(id)
        held = m
        lines = ln
        version++
    }

    fun of(id: String): List<Item> = held[id] ?: emptyList()
    fun known(id: String) = held.containsKey(id)

    fun indexAt(l: List<Item>, time: Long): Int {
        var a = 0
        var b = l.size
        while (a < b) { val m = (a + b) ushr 1; if (l[m].to <= time) a = m + 1 else b = m }
        return a
    }

    fun at(id: String, time: Long = System.currentTimeMillis()): Item? = of(id).let { l -> l.getOrNull(indexAt(l, time))?.takeIf { it.from <= time } }
    fun next(id: String, time: Long = System.currentTimeMillis()): Item? = of(id).let { l -> val i = indexAt(l, time); l.getOrNull(if (l.getOrNull(i)?.let { it.from <= time } == true) i + 1 else i) }
    fun line(id: String): String = lines[id] ?: ""

    /** A programme's picture, so many pixels large (FreeTV's picture service). */
    fun sized(pic: String, w: Int, h: Int): String = if (pic.isEmpty()) "" else "$pic?dsth=$h&dstw=$w&srcmode=0&srcx=0&srcy=0&quality=80&type=1&srcw=1/1&srch=1/1"
}
