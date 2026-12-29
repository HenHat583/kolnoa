package com.kolnoa.app.ui.bob

import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.text.TextUtils

// From BobTV's LiveTv.kt, as it is there: a channel's logo and its tile.
// Live TV: a channel's logo and tile, and the TV's page (the player: LivePlayer.kt, the guide: GuideUi.kt, the phone: PhoneLive.kt).

/**
 * A logo by itself, to stand on a dark ground: a plain background is taken out, the empty edge cut off, and dark letters that stood on
 * nothing become light ones (dark letters on a light shape stay). A picture, or a logo on its own strong colour, stays as it is.
 */
fun bareLogo(b: Bitmap): Bitmap {
    val w = b.width
    val h = b.height
    val px = IntArray(w * h)
    b.getPixels(px, 0, w, 0, 0, w, h)
    val corners = intArrayOf(px[0], px[w - 1], px[w * (h - 1)], px[w * h - 1])
    if (corners.all { Color.alpha(it) > 240 }) {
        fun spread(f: (Int) -> Int) = corners.maxOf(f) - corners.minOf(f)
        if (maxOf(spread(Color::red), spread(Color::green), spread(Color::blue)) >= 40) return b
        val g = intArrayOf(Color.red(px[0]), Color.green(px[0]), Color.blue(px[0]))
        val most = g.max()
        val light = most > 110
        // (white, black and very dark grounds go; a brand's own colour stays)
        if (light && g.min() < 215) return b
        for (i in px.indices) {
            // how much of each pixel isn't the ground, and what colour that part has
            val c = intArrayOf(Color.red(px[i]), Color.green(px[i]), Color.blue(px[i]))
            var a = 0f
            for (k in 0..2) a = maxOf(a, if (c[k] > g[k]) (c[k] - g[k]) / (255f - g[k]) else if (light && c[k] < g[k]) (g[k] - c[k]) / g[k].toFloat() else 0f)
            // (a dark ground is seldom quite even)
            val from = if (light) 0.05f else 0.16f
            if (a <= from) { px[i] = 0; continue }
            // what is well inside a shape keeps its own colour, only the rims let the ground through
            val own = ((a - 0.3f) / 0.4f).coerceIn(0f, 1f)
            fun un(k: Int) = (((c[k] - g[k]) / a + g[k]) * (1f - own) + c[k] * own).toInt().coerceIn(0, 255)
            px[i] = Color.argb((((a - from) / (1f - from)) * (1f - own) * 255 + own * 255).toInt(), un(0), un(1), un(2))
        }
        if (!light) return trimmed(px, w, h) ?: b
    }
    // dark patches, one by one: what is around them decides
    fun dark(p: Int) = Color.alpha(p) > 60 && maxOf(Color.red(p), Color.green(p), Color.blue(p)) < 122
    val seen = BooleanArray(px.size)
    val patch = IntArray(px.size)
    for (s in px.indices) {
        if (seen[s] || !dark(px[s])) continue
        var n = 0
        var at = 0
        var open = 0
        var shut = 0
        seen[s] = true
        patch[n++] = s
        while (at < n) {
            val i = patch[at++]
            val x = i % w
            val y = i / w
            for (d in 0..3) {
                val nx = x + (if (d == 0) 1 else if (d == 1) -1 else 0)
                val ny = y + (if (d == 2) 1 else if (d == 3) -1 else 0)
                if (nx < 0 || ny < 0 || nx >= w || ny >= h) { open++; continue }
                val j = ny * w + nx
                if (seen[j]) continue
                if (dark(px[j])) { seen[j] = true; patch[n++] = j } else if (Color.alpha(px[j]) <= 60) open++ else shut++
            }
        }
        if (open < shut) continue
        val hsv = FloatArray(3)
        for (k in 0 until n) {
            val i = patch[k]
            Color.colorToHSV(px[i], hsv)
            hsv[1] *= 0.3f
            hsv[2] = 0.97f
            px[i] = (Color.HSVToColor(hsv) and 0xFFFFFF) or (px[i] and 0xFF000000.toInt())
        }
    }
    // deep blues and reds get enough light to be seen
    for (i in px.indices) {
        val p = px[i]
        if (Color.alpha(p) < 8) continue
        val hi = maxOf(Color.red(p), Color.green(p), Color.blue(p))
        if (hi < 50 || hi - minOf(Color.red(p), Color.green(p), Color.blue(p)) < hi * 0.35f) continue
        val l = (0.30f * Color.red(p) + 0.59f * Color.green(p) + 0.11f * Color.blue(p)) / 255f
        if (l >= 0.36f) continue
        val k = (0.36f - l) / (1f - l) * 0.9f
        fun up(c: Int) = (c + (255 - c) * k).toInt()
        px[i] = Color.argb(Color.alpha(p), up(Color.red(p)), up(Color.green(p)), up(Color.blue(p)))
    }
    return trimmed(px, w, h) ?: b
}

/** The picture in [px] without its empty edge (null: it is all empty). */
private fun trimmed(px: IntArray, w: Int, h: Int): Bitmap? {
    var l = w; var t = h; var r = -1; var u = -1
    for (y in 0 until h) for (x in 0 until w) if (Color.alpha(px[y * w + x]) > 24) { if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > u) u = y }
    if (r < l) return null
    return Bitmap.createBitmap(px, t * w + l, w, r - l + 1, u - t + 1, Bitmap.Config.ARGB_8888)
}

/** A channel's logo on a field in the logo's own colours, [px] wide at most. [bare]: the logo by itself, for [alone]. */
class LiveLogo(private val ch: Live.Channel, private val px: Int, private val bare: Boolean = false, private val changed: () -> Unit) {
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val img = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val rect = RectF()
    private var logo: Bitmap? = null
    /** The logo is a whole picture: it fills the field. */
    private var whole = false
    private var top = 0xFF262A36.toInt()
    private var bottom = 0xFF12141B.toInt()
    private var w = 0f
    private var h = 0f
    /** The colour the logo is known by (0 = it is black and white, or not here yet). */
    var accent = 0; private set
    /** Whether there is a picture to show. */
    val there: Boolean get() = logo != null

    fun load() {
        if (logo != null || ch.logo.isEmpty()) return
        val take = { b: Bitmap? ->
            if (b != null) {
                logo = b
                runCatching { colours(b) }
                w = 0f
                changed()
            }
        }
        if (bare) Images.made(ch.logo, px, "bare", ::bareLogo, cb = take) else Images.load(ch.logo, px, cb = take)
    }

    /** The ground a logo brings along (0 = it has none, it stands on whatever is there). */
    val ground: Int get() = if (solid) top else 0
    private var solid = false

    /** The logo alone in the middle of [at]: wide or tall, every one covers about the same area. */
    fun alone(canvas: Canvas, at: RectF, round: Float) {
        val b = logo ?: return
        if (whole) { draw(canvas, at, round); return }
        val k = if (solid) minOf(at.width() / b.width, at.height() / b.height) else
            minOf(Math.sqrt((at.width() * at.height() * 0.21f / (b.width.toFloat() * b.height)).toDouble()).toFloat(), at.width() * 0.68f / b.width, at.height() * 0.54f / b.height)
        val x = at.centerX()
        val y = at.centerY()
        rect.set(x - b.width * k / 2f, y - b.height * k / 2f, x + b.width * k / 2f, y + b.height * k / 2f)
        canvas.drawBitmap(b, null, rect, img)
    }

    /** The tile's colours from the logo: a dark logo gets a light tile, a light one a deep shade of its own colour. */
    private fun colours(b: Bitmap) {
        val s = Bitmap.createScaledBitmap(b, 24, 24, true)
        // (the strong colours count, by how strong they are; hues go round, so they are added up as directions)
        var sx = 0.0; var sy = 0.0; var many = 0f
        val hsv0 = FloatArray(3)
        for (x in 0 until 24) for (y in 0 until 24) {
            val p = s.getPixel(x, y)
            if (Color.alpha(p) < 128) continue
            Color.colorToHSV(p, hsv0)
            val k = hsv0[1] * hsv0[2]
            if (k < 0.25f) continue
            many += k
            sx += Math.cos(Math.toRadians(hsv0[0].toDouble())) * k
            sy += Math.sin(Math.toRadians(hsv0[0].toDouble())) * k
        }
        if (many > 12f && Math.hypot(sx, sy) > many * 0.35) accent = Color.HSVToColor(floatArrayOf(((Math.toDegrees(Math.atan2(sy, sx)) + 360) % 360).toFloat(), 0.8f, 0.9f))
        val corners = listOf(s.getPixel(0, 0), s.getPixel(23, 0), s.getPixel(0, 23), s.getPixel(23, 23))
        val aspect = b.width.toFloat() / b.height
        if (corners.all { Color.alpha(it) > 240 }) {
            fun spread(f: (Int) -> Int) = corners.maxOf(f) - corners.minOf(f)
            val one = maxOf(spread(Color::red), spread(Color::green), spread(Color::blue)) < 40
            solid = true
            whole = if (one) aspect in 1.6f..1.95f else aspect in 1.3f..2.3f
            top = corners[0]
            bottom = corners[0]
            return
        }
        var n = 0; var r = 0L; var g = 0L; var bl = 0L
        for (x in 0 until 24) for (y in 0 until 24) {
            val p = s.getPixel(x, y)
            if (Color.alpha(p) > 128) { n++; r += Color.red(p); g += Color.green(p); bl += Color.blue(p) }
        }
        if (n == 0) return
        val c = Color.rgb((r / n).toInt(), (g / n).toInt(), (bl / n).toInt())
        if ((0.30f * Color.red(c) + 0.59f * Color.green(c) + 0.11f * Color.blue(c)) / 255f < 0.42f) {
            top = 0xFFF7F8FB.toInt()
            bottom = 0xFFD6DAE4.toInt()
        } else {
            val hsv = FloatArray(3)
            Color.colorToHSV(c, hsv)
            hsv[1] = minOf(1f, hsv[1] * 1.2f)
            hsv[2] = 0.34f
            top = Color.HSVToColor(hsv)
            hsv[2] = 0.11f
            bottom = Color.HSVToColor(hsv)
        }
    }

    /** The paints for this size (made once, not on every frame). */
    private fun size(nw: Float, nh: Float) {
        if (nw == w && nh == h) return
        w = nw
        h = nh
        fill.shader = LinearGradient(0f, 0f, w, h, top, bottom, Shader.TileMode.CLAMP)
        val b = logo
        img.shader = if (b == null || !whole || !fits(b)) null else {
            val k = maxOf(w / b.width, h / b.height)
            val m = Matrix()
            m.setScale(k, k)
            m.postTranslate((w - b.width * k) / 2f, (h - b.height * k) / 2f)
            BitmapShader(b, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).also { it.setLocalMatrix(m) }
        }
    }

    /** A whole picture fills a field of about its own shape; in a much wider one (the guide's) it would lose its top and bottom. */
    private fun fits(b: Bitmap) = (w / h) / (b.width.toFloat() / b.height) in 0.75f..1.33f

    fun draw(canvas: Canvas, at: RectF, round: Float) {
        size(at.width(), at.height())
        canvas.save()
        canvas.translate(at.left, at.top)
        rect.set(0f, 0f, w, h)
        canvas.drawRoundRect(rect, round, round, fill)
        logo?.let { b ->
            if (whole && fits(b)) canvas.drawRoundRect(rect, round, round, img)
            else {
                // every logo covers about the same area, and a small one is never blown up into mush
                val k = if (whole) minOf(w / b.width, h / b.height) else minOf(Math.sqrt((w * h * 0.24f / (b.width.toFloat() * b.height)).toDouble()).toFloat(), w * 0.74f / b.width, h * 0.62f / b.height, 2.4f)
                val lw = b.width * k
                val lh = b.height * k
                rect.set((w - lw) / 2f, (h - lh) / 2f, (w + lw) / 2f, (h + lh) / 2f)
                canvas.drawBitmap(b, null, rect, img)
            }
        }
        canvas.restore()
    }
}

/** One channel: its logo on a tile, under it how far the programme is, the channel's name and what is on. */
/**
 * One channel's tile (BobTV's ChannelTile, drawn into a Compose canvas): its logo on a field, under it how far the programme is,
 * the channel's name and what is on. [nameRoom]: the room for the words under the picture.
 */
class TileArt(val ch: Live.Channel, private val nameRoom: Int = NAME, private val changed: () -> Unit) {
    companion object {
        /** The room for the words under the picture (design px). */
        const val NAME = 84
    }
    private val logo = LiveLogo(ch, UI.px(280)) { changed() }
    private val ring = Paint(Paint.ANTI_ALIAS_FLAG).also { it.style = Paint.Style.STROKE }
    private val bar = Paint(Paint.ANTI_ALIAS_FLAG)
    private val text = textPaint(UI.pf(23), Theme.NAV, Fonts.medium)
    private val small = textPaint(UI.pf(20), Theme.DIM, Fonts.sans)
    private val rect = RectF()
    private var line = ""
    private var what = ""
    private var whatShown = ""
    private var part = -1f
    private var w = 0
    private var h = 0

    init { logo.load() }

    /** What is on now, from the guide held; true when it changed. */
    fun programme(): Boolean {
        val now = System.currentTimeMillis()
        val i = Guide.at(ch.id, now)
        val s = i?.title ?: Guide.line(ch.id)
        val p = i?.let { Math.round(it.part(now) * maxOf(1, w)) / maxOf(1, w).toFloat() } ?: -1f
        if (s == what && p == part) return false
        if (s != what) { what = s; fit() }
        part = p
        return true
    }

    private fun fit() { whatShown = TextUtils.ellipsize(what, small, w.toFloat(), TextUtils.TruncateAt.END).toString() }

    fun draw(canvas: Canvas, width: Int, height: Int, focused: Boolean, current: Boolean) {
        if (width != w || height != h) {
            w = width; h = height
            line = TextUtils.ellipsize(ch.name, text, w.toFloat(), TextUtils.TruncateAt.END).toString()
            fit()
            programme()
        }
        val w = width.toFloat()
        val h = (height - UI.px(nameRoom)).toFloat()
        val r = UI.pf(22)
        rect.set(0f, 0f, w, h)
        logo.draw(canvas, rect, r)
        if (focused || current) {
            ring.color = if (focused) Color.WHITE else Theme.CHROME_MID
            ring.strokeWidth = UI.pf(if (focused) 5 else 3)
            val k = ring.strokeWidth / 2f
            rect.set(k, k, w - k, h - k)
            canvas.drawRoundRect(rect, r - k, r - k, ring)
        }
        val on = focused || current
        if (part >= 0f) {
            val y = h + UI.pf(9)
            val t = UI.pf(4)
            bar.color = 0x24FFFFFF
            canvas.drawRoundRect(r, y, w - r, y + t, t / 2, t / 2, bar)
            bar.color = if (on) Color.WHITE else Theme.CHROME_LO
            canvas.drawRoundRect(r, y, r + (w - 2 * r) * part, y + t, t / 2, t / 2, bar)
        }
        text.color = if (on) Color.WHITE else Theme.NAV
        canvas.drawText(line, (w - text.measureText(line)) / 2f, h + UI.pf(41), text)
        if (whatShown.isNotEmpty()) {
            small.color = if (on) Theme.BODY else Theme.DIM
            canvas.drawText(whatShown, (w - small.measureText(whatShown)) / 2f, h + UI.pf(70), small)
        }
    }
}
