package com.kolnoa.app.ui.bob

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.view.GestureDetector
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.widget.OverScroller
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Locale

private const val MIN = 60_000L

/**
 * The guide itself, on the TV, on phones and over a channel that plays. Two ways to look at it: channels down and time across, or
 * ([columns]) channels side by side and time down.
 *
 * Every programme gets the room its name needs, however short it is, so blocks aren't exactly as long as they last. What keeps the
 * channels together is one line across all of them: whatever it crosses runs at the time written on it. Scrolling moves the line
 * through time, and each channel slides past it at its own pace. A name stays in sight as long as its block has room for it.
 *
 * Remote: one way changes the channel, the other the programme, OK opens the channel. Touch: drag any way, a tap opens what runs now
 * and tells about the rest. Only what is on screen is drawn.
 *
 * Its look: plain dark surfaces that keep quiet, and what the line crosses stands out with its own picture, on a ground in the picture's
 * colour. Words are never crossed by the line, and a block that runs out of the view keeps its shape at the edge.
 */
class GuideView(c: Context, private val phone: Boolean) : View(c) {
    /** A channel was picked. */
    var open: (Live.Channel) -> Unit = {}
    /** What is looked at changed. */
    var look: (Live.Channel, Guide.Item?) -> Unit = { _, _ -> }
    /** A finger asks about something that isn't on now; null: it is marked, and [look] hears of it. */
    var ask: ((Live.Channel, Guide.Item) -> Unit)? = null
    /** Up again on the first channel, with the remote or pulled down with a finger: out of the guide (null: there is no way out there). */
    var leave: (() -> Unit)? = null
    /** OK on [Guide.Item] (null: none) of a channel (Kolnoa: now = watch, before = catch-up, later = record); null = [open]. */
    var choose: ((Live.Channel, Guide.Item?) -> Unit)? = null
    /** The remote's Menu key, or a long OK, on a channel. */
    var menu: ((Live.Channel, Guide.Item?) -> Unit)? = null
    /** How far back a channel's programmes can be watched again (ms, 0 = not at all). */
    var archive: (Live.Channel) -> Long = { 0L }
    /** The channels were scrolled. */
    var moved: (() -> Unit)? = null
    private var movedAt = 0f

    val far: Boolean get() = channels.isNotEmpty() && across > 0 && off > across * 1.5f
    val sideways: Boolean get() = columns
    /** Back to the first channel; the time stays where it is. */
    fun toTop() {
        scroller.forceFinished(true)
        off = minOf(off, across * 1.5f)
        toOff = 0f
        frameAt = 0L
        invalidate()
    }

    /** Channels side by side and time down. */
    var columns = false
        set(v) {
            if (field == v) return
            field = v
            told.clear()
            lanes.clear()
            arts.clear()
            // (what runs out softly does so the other way now)
            bright = null
            edge1 = null
            edge2 = null
            if (width > 0) { place(); pick(false) }
        }

    private var channels: List<Live.Channel> = emptyList()
    private val logos = HashMap<String, LiveLogo>()

    private val gap = UI.pf(if (phone) 8 else 8)
    private val round = UI.pf(if (phone) 18 else 14)
    private val padX = UI.pf(if (phone) 20 else 18)
    private val padY = UI.pf(if (phone) 16 else 14)

    // the frame around the programmes: the channels' logos on one side, the time on the other
    private val left: Float get() = UI.pf(if (columns) (if (phone) 92 else 116) else (if (phone) 150 else 214))
    private val top: Float get() = UI.pf(if (columns) (if (phone) 112 else 112) else (if (phone) 64 else 60))
    /** How broad a channel's lane is. */
    private val lane: Float get() = if (!columns) UI.pf(if (phone) 146 else 108) else {
        // (part of the next channel shows, so it is clear that there are more; on a phone only its edge, never half its words)
        val n = maxOf(1, Math.round((width - left) / UI.pf(if (phone) 290 else 300) - 0.35f))
        if (phone) (width - left - UI.pf(PEEK)) / n else (width - left) / (n + 0.35f)
    }
    /** On a phone channels side by side come to rest as whole ones. */
    private val whole: Boolean get() = phone && columns
    private fun settled(p: Float) = if (whole) (Math.round(p / lane) * lane).coerceIn(0f, maxOff) else p
    private val perMin: Float get() = UI.pf(if (columns) (if (phone) 4.8f else 4.4f) else (if (phone) 6.6f else 8f))
    /** The least and the most room of a programme along the time. */
    private val least: Float get() = UI.pf(if (columns) (if (phone) 168 else 136) else (if (phone) 250 else 244))
    private val most: Float get() = UI.pf(if (columns) (if (phone) 460 else 380) else (if (phone) 560 else 800))
    /** How far in the line stands. No name takes more room than this, so what the line crosses has its name in sight right up to its end. */
    private val mark: Float get() = UI.pf(if (columns) (if (phone) 204 else 168) else (if (phone) 310 else 330))

    private val along: Float get() = if (columns) height - top else width - left
    private val across: Float get() = if (columns) width - left else height - top

    /** Where minutes are counted from: the half hour before last. */
    private var reach = 60 * MIN
    private var zero = System.currentTimeMillis().let { it - it % (30 * MIN) } - reach
    private var last = 49 * 60f

    // the time on the line (minutes from [zero]) and how far the channels are scrolled, and where both are going
    private var at = 60f
    private var off = 0f
    private var toAt = 60f
    private var toOff = 0f
    private var frameAt = 0L
    /** The line stands on now, and moves on with it. */
    private var follow = true

    // what the remote is on
    private var row = 0
    private var sel: Guide.Item? = null
    private var anchor = System.currentTimeMillis()
    /** A finger chose [sel] (a phone has no remote to rest on it). */
    private var touched = false
    private val lit: Boolean get() = isFocused || touched

    private val cell = Paint(Paint.ANTI_ALIAS_FLAG)
    private val line = Paint(Paint.ANTI_ALIAS_FLAG)
    private val title = textPaint(UI.pf(if (phone) 28 else 25), Color.WHITE, Fonts.medium, -0.005f)
    private val small = textPaint(UI.pf(if (phone) 22 else 20), Theme.DIM, Fonts.sans)
    private val label = textPaint(UI.pf(if (phone) 24 else 22), Theme.NAV, Fonts.medium)
    private val pill = textPaint(UI.pf(if (phone) 23 else 21), Color.WHITE, Fonts.bold)
    private val nameP = textPaint(UI.pf(20), Theme.NAV, Fonts.medium)
    private val rect = RectF()

    init {
        isFocusable = !phone
        isFocusableInTouchMode = !phone
        if (android.os.Build.VERSION.SDK_INT >= 26) defaultFocusHighlightEnabled = false
        contentDescription = "TV guide"
    }

    // ------------------------------------------------------------------ time along a channel

    /** Where each programme of a channel lies along its lane (pixels), and back. */
    private inner class Lane(val l: List<Guide.Item>) {
        val a = FloatArray(l.size)
        val b = FloatArray(l.size)

        init {
            var p = 0f
            for (i in l.indices) {
                // (nothing known for a while: a gap, a short one)
                if (i > 0) p += ((l[i].from - l[i - 1].to) / MIN * perMin).coerceIn(0f, least)
                a[i] = p
                p += ((l[i].to - l[i].from) / MIN * perMin).coerceIn(need(l[i].title), most)
                b[i] = p
            }
        }

        private fun part(t: Long, from: Long, to: Long) = if (to <= from) 0f else (t - from).toFloat() / (to - from)

        fun pos(t: Long): Float {
            if (l.isEmpty()) return (t - zero) / MIN.toFloat() * perMin
            val i = Guide.indexAt(l, t)
            return when {
                i == l.size -> b[i - 1] + (t - l[i - 1].to) / MIN.toFloat() * perMin
                l[i].from <= t -> a[i] + (b[i] - a[i]) * part(t, l[i].from, l[i].to)
                i == 0 -> a[0] - (l[0].from - t) / MIN.toFloat() * perMin
                else -> b[i - 1] + (a[i] - b[i - 1]) * part(t, l[i - 1].to, l[i].from)
            }
        }

        fun time(p: Float): Long {
            if (l.isEmpty()) return zero + (p / perMin * MIN).toLong()
            val i = first(p)
            return when {
                i == l.size -> l[i - 1].to + ((p - b[i - 1]) / perMin * MIN).toLong()
                a[i] <= p -> l[i].from + ((p - a[i]) / (b[i] - a[i]) * (l[i].to - l[i].from)).toLong()
                i == 0 -> l[0].from - ((a[0] - p) / perMin * MIN).toLong()
                a[i] <= b[i - 1] -> l[i].from
                else -> l[i - 1].to + ((p - b[i - 1]) / (a[i] - b[i - 1]) * (l[i].from - l[i - 1].to)).toLong()
            }
        }

        /** The first programme that ends after [p]. */
        fun first(p: Float): Int {
            var x = 0
            var y = b.size
            while (x < y) { val m = (x + y) ushr 1; if (b[m] <= p) x = m + 1 else y = m }
            return x
        }
    }

    /** The room a programme with this name can't do without: a long name has a longer block. */
    private fun need(name: String): Float {
        val w = title.measureText(name)
        if (!columns) return if (w <= (least - gap - 2 * padX) * 1.6f) least else (w * 0.6f + 2 * padX + gap).coerceIn(least, mark)
        val lines = Math.ceil((w * 1.15f / (lane - gap - 2 * padX)).toDouble()).toInt()
        return (lines * title.textSize * 1.2f + small.textSize * 1.35f + 2 * padY + gap).coerceIn(least, mark)
    }

    private val lanes = HashMap<String, Lane>()
    private fun lane(r: Int): Lane = channels[r].id.let { id -> lanes.getOrPut(id) { Lane(Guide.of(id)) } }
    private fun items(r: Int): List<Guide.Item> = if (r in channels.indices) lane(r).l else emptyList()

    // ------------------------------------------------------------------ what is shown

    /** Shows [l], standing on [id]. */
    fun show(l: List<Live.Channel>, id: String) {
        channels = l
        // (Kolnoa: the guide reaches back as far as catch-up does, a day at most)
        reach = maxOf(60 * MIN, minOf(24 * 60 * MIN, l.maxOfOrNull { archive(it) } ?: 0L))
        zero = System.currentTimeMillis().let { it - it % (30 * MIN) } - reach
        last = (reach + 48 * 60 * MIN) / MIN.toFloat() + 60f
        lanes.clear()
        row = l.indexOfFirst { it.id == id }.coerceAtLeast(0)
        anchor = System.currentTimeMillis()
        follow = true
        touched = false
        if (width > 0) place()
        pick(false)
    }

    /** The channel stood on in the middle, the line where it was (on now at first). */
    private fun place() {
        toOff = settled((row * lane - (across - lane) / 2f).coerceIn(0f, maxOff))
        if (follow) toAt = nowMin()
        off = toOff
        at = toAt
    }

    /** A newer guide is there, or time went by. */
    fun fresh() {
        told.clear()
        lanes.clear()
        if (!phone) { pick(false); return }
        // (the page stays where the finger left it)
        val l = items(row)
        sel = l.getOrNull(Guide.indexAt(l, anchor))
        channels.getOrNull(row)?.let { look(it, sel) }
        invalidate()
    }

    /** Pictures came: what is looked at is told again, and drawn with its own. */
    fun pictured() {
        channels.getOrNull(row)?.let { look(it, sel) }
        invalidate()
    }

    /** To another time (0 = now). */
    fun jump(time: Long) {
        val now = System.currentTimeMillis()
        follow = time <= now
        anchor = maxOf(now, time)
        toAt = min(anchor).coerceIn(0f, last)
        // (a day away isn't scrolled through, only the last bit of the way)
        if (Math.abs(toAt - at) > 150f) at = toAt - Math.signum(toAt - at) * 90f
        val l = items(row)
        sel = l.getOrNull(Guide.indexAt(l, anchor))
        if (!phone) channels.getOrNull(row)?.let { look(it, sel) }
        scroller.forceFinished(true)
        frameAt = 0L
        invalidate()
    }

    private fun min(t: Long) = (t - zero) / MIN.toFloat()
    private fun nowMin() = min(System.currentTimeMillis())
    private fun timeOf(m: Float) = zero + (m * MIN).toLong()
    private val maxOff: Float get() = maxOf(0f, channels.size * lane - across + UI.pf(if (phone) PEEK else 16))

    /** The programme at the remote's place in time, with the line on it and its channel in view. */
    private fun pick(smooth: Boolean = true) {
        val l = items(row)
        sel = l.getOrNull(Guide.indexAt(l, anchor))
        channels.getOrNull(row)?.let { look(it, sel) }
        if (!phone) {
            val now = System.currentTimeMillis()
            follow = anchor in (now - MIN)..(now + MIN)
            toAt = min(if (anchor < now - MIN) anchor else maxOf(now, anchor)).coerceIn(0f, last)
        }
        val h = across
        if (h > 0 && (!phone || !smooth)) {
            val y = row * lane
            if (y - lane < toOff) toOff = y - lane
            if (y + 2 * lane > toOff + h) toOff = y + 2 * lane - h
            toOff = toOff.coerceIn(0f, maxOff)
        }
        if (!smooth) { at = toAt; off = toOff }
        frameAt = 0L
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) {
        told.clear()
        lanes.clear()
        place()
        pick(false)
    }

    private val tick = object : Runnable {
        override fun run() {
            val s = sel
            if (follow && scroller.isFinished && way == 0) toAt = nowMin()
            // (what was on has ended: the one after it)
            if (s != null && s.to <= System.currentTimeMillis()) { anchor = System.currentTimeMillis(); pick() } else invalidate()
            postDelayed(this, 10_000)
        }
    }

    override fun onAttachedToWindow() { super.onAttachedToWindow(); postDelayed(tick, 10_000) }
    override fun onDetachedFromWindow() { removeCallbacks(tick); super.onDetachedFromWindow() }

    // ------------------------------------------------------------------ colours

    private val tints = HashMap<String, IntArray>()

    /** The ground of what is on when it has no picture: a deep shade of its channel's own colour, or plain when the logo has none. */
    private fun tint(ch: Live.Channel): Int {
        val c = logos[ch.id]?.accent ?: 0
        tints[ch.id]?.let { if (it[0] == c) return it[1] }
        return (if (c == 0) NOW else shade(c)).also { tints[ch.id] = intArrayOf(c, it) }
    }

    /** [c] as a ground for white words: its hue, deep and calm. */
    private fun shade(c: Int): Int {
        val hsv = FloatArray(3)
        Color.colorToHSV(c, hsv)
        hsv[1] = minOf(hsv[1] * 1.15f, 0.62f)
        hsv[2] = 0.27f
        // (blue looks darker than it is, yellow and green lighter)
        val l = Color.HSVToColor(hsv).let { (0.30f * Color.red(it) + 0.59f * Color.green(it) + 0.11f * Color.blue(it)) / 255f }
        hsv[2] = (0.27f * 0.18f / maxOf(0.05f, l)).coerceIn(0.2f, 0.34f)
        return Color.HSVToColor(hsv)
    }

    private fun fade(c: Int, k: Float) = (c and 0xFFFFFF) or ((Color.alpha(c) * k).toInt().coerceIn(0, 255) shl 24)

    private fun mix(a: Int, b: Int, k: Float): Int {
        if (k <= 0f) return a
        if (k >= 1f) return b
        fun ch(x: Int, y: Int) = (x + (y - x) * k).toInt()
        return Color.rgb(ch(Color.red(a), Color.red(b)), ch(Color.green(a), Color.green(b)), ch(Color.blue(a), Color.blue(b)))
    }

    /** What lights up or goes out does so softly: [f] = the remote is on it, [c] = the line crosses it. */
    private class Soft(var f: Float, var c: Float) { var seen = 0L }
    private val softs = java.util.IdentityHashMap<Any, Soft>()
    private var step = 0f
    private var moving = false

    private fun soft(key: Any, f: Boolean, c: Boolean): Soft {
        val s = softs[key] ?: Soft(if (f) 1f else 0f, if (c) 1f else 0f).also { softs[key] = it }
        s.seen = frameAt
        s.f = toward(s.f, if (f) 1f else 0f)
        s.c = toward(s.c, if (c) 1f else 0f)
        return s
    }

    private fun toward(v: Float, to: Float): Float {
        if (v == to) return v
        val n = v + (to - v) * step
        if (Math.abs(to - n) < 0.02f) return to
        moving = true
        return n
    }

    // ------------------------------------------------------------------ pictures

    /** A programme's picture and the ground it runs out into. */
    private inner class Art {
        val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
        val veil = Paint(Paint.ANTI_ALIAS_FLAG)
        val place = Matrix()
        var b: Bitmap? = null
        var ground = NOW
        var since = 0L

        fun take(p: Bitmap) {
            ground = runCatching { groundOf(p) }.getOrDefault(NOW)
            paint.shader = BitmapShader(p, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
            veil.shader = veilOf(ground)
            since = System.nanoTime()
            b = p
            invalidate()
        }
    }

    /** From a colour to nothing over one pixel, along the time; it is stretched to where it is needed. */
    private fun veilOf(c: Int): Shader = LinearGradient(0f, 0f, if (columns) 0f else 1f, if (columns) 1f else 0f,
        intArrayOf(c, fade(c, 0.95f), fade(c, 0.66f), fade(c, 0.26f), fade(c, 0.07f)), floatArrayOf(0f, 0.32f, 0.6f, 0.82f, 1f), Shader.TileMode.CLAMP)

    private val arts = object : LinkedHashMap<String, Art>(32, 0.75f, true) {
        override fun removeEldestEntry(e: MutableMap.MutableEntry<String, Art>?) = size > 36
    }

    private fun art(i: Guide.Item): Art? {
        if (i.pic.isEmpty()) return null
        arts[i.pic]?.let { return it }
        // (nothing is fetched for what only flies past)
        if (!scroller.isFinished || Math.abs(toAt - at) > 30f) return null
        val a = Art()
        arts[i.pic] = a
        val url = Guide.sized(i.pic, 480, 270)
        post { Images.load(url, UI.px(if (phone) 290 else 220)) { b -> if (b != null) a.take(b) } }
        return a
    }

    /** The colour a picture is remembered by, as a ground. */
    private fun groundOf(p: Bitmap): Int {
        val s = Bitmap.createScaledBitmap(p, 12, 12, true)
        val hsv = FloatArray(3)
        var r = 0f; var g = 0f; var b = 0f; var n = 0f
        for (x in 0 until 12) for (y in 0 until 12) {
            val c = s.getPixel(x, y)
            Color.colorToHSV(c, hsv)
            val k = 0.08f + hsv[1] * hsv[2]
            r += Color.red(c) * k; g += Color.green(c) * k; b += Color.blue(c) * k; n += k
        }
        return shade(Color.rgb((r / n).toInt(), (g / n).toInt(), (b / n).toInt()))
    }

    /** [a] in the block in [rect], [k] of it to be seen: at the end of the block that is in view, running out before the words end at [words]. */
    private fun picture(canvas: Canvas, a: Art, k: Float, f: Float, words: Float) {
        val b = a.b ?: return
        val w: Float
        val h: Float
        val x: Float
        val y: Float
        if (columns) {
            w = rect.width()
            h = w * 9 / 16
            x = rect.left
            y = minOf(rect.bottom, height.toFloat()) - h
        } else {
            h = rect.height()
            w = h * 16 / 9
            x = minOf(rect.right, width.toFloat()) - w
            y = rect.top
        }
        val z = maxOf(w / b.width, h / b.height)
        a.place.setScale(z, z)
        a.place.postTranslate(x + (w - b.width * z) / 2, y + (h - b.height * z) * 0.35f)
        a.paint.shader?.setLocalMatrix(a.place)
        a.paint.alpha = (255 * k).toInt()
        canvas.drawRoundRect(rect, round, round, a.paint)
        val from = if (columns) y else x
        val long = maxOf((if (columns) h else w) * 0.62f, (words - from) / 0.46f)
        a.place.setScale(if (columns) 1f else long, if (columns) long else 1f)
        a.place.postTranslate(if (columns) 0f else from, if (columns) from else 0f)
        a.veil.shader?.setLocalMatrix(a.place)
        a.veil.alpha = (255 * k).toInt()
        canvas.drawRoundRect(rect, round, round, a.veil)
        if (f > 0f) {
            val v = bright ?: Paint(Paint.ANTI_ALIAS_FLAG).also { it.shader = veilOf(Theme.FG); bright = it }
            v.shader?.setLocalMatrix(a.place)
            v.alpha = (255 * f).toInt()
            canvas.drawRoundRect(rect, round, round, v)
        }
    }
    private var bright: Paint? = null

    // ------------------------------------------------------------------ words

    /** A programme's words, laid out once for the room its block has. */
    private class Words(val room: Int, val title: StaticLayout, val wide: Float, val time: String, val about: StaticLayout?, val aboutWide: Float)
    private val told = java.util.IdentityHashMap<Any, Words>()

    private fun words(key: Any, name: String, from: Long, to: Long, more: String, w: Float, h: Float): Words {
        val full = (w - 2 * padX).toInt()
        told[key]?.let { if (it.room == full) return it }
        // (no wider than what stays in sight, see [mark])
        val room = if (columns || from == 0L) full else minOf(full, (mark - gap - 2 * padX).toInt())
        if (told.size > 900) told.clear()
        val lineH = title.textSize * 1.2f
        val space = h - 2 * padY - small.textSize * 1.35f
        val many = if (!columns) 2 else (space / lineH).toInt().coerceIn(2, 5)
        var l = layoutText(name, TextPaint(title), room, many)
        // (still too long: a little smaller)
        if (l.text.length != name.length) l = layoutText(name, TextPaint(title).also { it.textSize = title.textSize * 0.86f }, room, many)
        fun wideOf(s: StaticLayout): Float { var m = 0f; for (i in 0 until s.lineCount) m = maxOf(m, s.getLineWidth(i)); return m }
        val wide = wideOf(l)
        val time = if (from == 0L) "" else (clock(from) + " \u2013 " + clock(to)).let { if (small.measureText(it) <= room) it else clock(from) }
        // (a long one in a column has room for a word about it)
        val rest = ((space - l.height - UI.pf(8)) / (small.textSize * 1.3f)).toInt()
        val about = if (columns && rest >= 1 && more.isNotEmpty()) layoutText(more, TextPaint(small), room, minOf(rest, 6), 1.08f) else null
        return Words(full, l, maxOf(wide, small.measureText(time)), time, about, about?.let { wideOf(it) } ?: 0f).also { told[key] = it }
    }

    // ------------------------------------------------------------------ drawing

    override fun onDraw(canvas: Canvas) {
        val n = System.nanoTime()
        val dt = if (frameAt == 0L || n - frameAt > 100_000_000L) 0.016f else (n - frameAt) / 1e9f
        step = 1f - Math.exp(-dt * 15.0).toFloat()
        moving = false
        if (at != toAt || off != toOff) {
            val k = 1f - Math.exp(-dt * 13.0).toFloat()
            at += (toAt - at) * k
            off += (toOff - off) * k
            if (Math.abs(toAt - at) < 0.04f) at = toAt
            if (Math.abs(toOff - off) < 0.6f) off = toOff
            moving = true
        }
        frameAt = n
        if (off != movedAt) { movedAt = off; moved?.let { post(it) } }
        val w = width.toFloat()
        val h = height.toFloat()
        val now = System.currentTimeMillis()
        val time = timeOf(at)
        val live = Math.abs(time - now) < 90_000L
        lineColor = if (live) LIVE_RED else 0xFFC9CDD8.toInt()
        val minute = time / MIN
        if (minute != saidAt || live != saidLive) { saidAt = minute; saidLive = live; timed?.let { post { it(time, live) } } }
        line.color = lineColor
        val half = UI.pf(1.5f)
        if (columns) canvas.drawRect(left - gap, top + mark - half, w, top + mark + half, line)
        else canvas.drawRect(left + mark - half, top - gap, left + mark + half, h, line)
        if (channels.isNotEmpty()) {
            val a = (off / lane).toInt().coerceIn(0, channels.size - 1)
            val b = ((off + across) / lane).toInt().coerceIn(a, channels.size - 1)
            // (the logos first: they know the colours)
            canvas.save()
            if (columns) canvas.clipRect(left, 0f, w, top) else canvas.clipRect(0f, top, left, h)
            for (r in a..b) channel(canvas, r)
            canvas.restore()
            canvas.save()
            canvas.clipRect(left, top, w, h)
            for (r in a..b) blocks(canvas, r, time, now)
            canvas.restore()
        }
        edges(canvas, w, h)
        clockLine(canvas, time, now)
        if (softs.size > 0) { val i = softs.values.iterator(); while (i.hasNext()) if (i.next().seen != frameAt) i.remove() }
        if (moving) postInvalidateOnAnimation()
    }

    /** Runs when the line comes to another minute: the time on it, and whether that is now. */
    var timed: ((Long, Boolean) -> Unit)? = null
    private var saidAt = 0L
    private var saidLive = false
    /** The time the line stands on, and whether that is now. */
    val time: Long get() = timeOf(at)
    val live: Boolean get() = Math.abs(time - System.currentTimeMillis()) < 90_000L

    /** Where the channels go on beyond the view, they run out softly. */
    private fun edges(canvas: Canvas, w: Float, h: Float) {
        val d = UI.pf(if (phone) 26 else 22)
        val e = if (whole) UI.pf(PEEK) else d * 2.4f
        if (edge1 == null) {
            fun g(a: Int, b: Int, n: Float) = Paint().also { it.shader = LinearGradient(0f, 0f, if (columns) n else 0f, if (columns) 0f else n, a, b, Shader.TileMode.CLAMP) }
            edge1 = g(Theme.BG, fade(Theme.BG, 0f), d)
            edge2 = g(fade(Theme.BG, 0f), if (whole) fade(Theme.BG, 0.8f) else Theme.BG, e)
        }
        // (whole channels at rest have a clean edge)
        val k = minOf(1f, (if (whole) (off % lane).let { minOf(it, lane - it) } else off) / d)
        if (k > 0f) {
            canvas.save()
            canvas.translate(if (columns) left else 0f, if (columns) 0f else top)
            edge1!!.alpha = (255 * k).toInt()
            if (columns) canvas.drawRect(0f, 0f, d, h, edge1!!) else canvas.drawRect(0f, 0f, w, d, edge1!!)
            canvas.restore()
        }
        val rest = minOf(1f, (maxOff - off) / d)
        if (rest > 0f) {
            canvas.save()
            canvas.translate(if (columns) w - e else 0f, if (columns) 0f else h - e)
            edge2!!.alpha = (255 * rest).toInt()
            if (columns) canvas.drawRect(0f, 0f, e, h, edge2!!) else canvas.drawRect(0f, 0f, w, e, edge2!!)
            canvas.restore()
        }
    }
    private var edge1: Paint? = null
    private var edge2: Paint? = null

    private var lineColor = 0

    /** The line where it goes through the block in [rect]: over its picture, but not through its words (from [l], [t] to [r], [b]). */
    private fun through(canvas: Canvas, k: Float, f: Float, l: Float, t: Float, r: Float, b: Float) {
        val half = UI.pf(1.5f)
        val air = UI.pf(7)
        line.color = fade(if (lineColor == LIVE_RED) lineColor else mix(lineColor, 0xFF8A90A0.toInt(), f), k)
        if (columns) {
            val y = top + mark
            if (y <= rect.top || y >= rect.bottom) return
            if (y > t - air && y < b + air) {
                canvas.drawRect(rect.left, y - half, l - air, y + half, line)
                if (r + air < rect.right) canvas.drawRect(r + air, y - half, rect.right, y + half, line)
            } else canvas.drawRect(rect.left, y - half, rect.right, y + half, line)
        } else {
            val x = left + mark
            if (x <= rect.left || x >= rect.right) return
            if (x > l - air && x < r + air) {
                canvas.drawRect(x - half, rect.top, x + half, t - air, line)
                canvas.drawRect(x - half, b + air, x + half, rect.bottom, line)
            } else canvas.drawRect(x - half, rect.top, x + half, rect.bottom, line)
        }
    }

    /** The time on the line: red while it stands on now. */
    private fun clockLine(canvas: Canvas, time: Long, now: Long) {
        val live = lineColor == LIVE_RED
        line.color = lineColor
        val s = clock(if (live) now else time)
        pill.color = if (live) Color.WHITE else Theme.BG
        val pw = pill.measureText(s) + UI.pf(if (columns) 18 else 26)
        val ph = pill.textSize + UI.pf(15)
        val x = if (columns) (left - gap) / 2f else left + mark
        val y = if (columns) top + mark else (top - gap) / 2f
        rect.set(x - pw / 2, y - ph / 2, x + pw / 2, y + ph / 2)
        canvas.drawRoundRect(rect, ph / 2, ph / 2, line)
        canvas.drawText(s, x - pill.measureText(s) / 2, y - (pill.ascent() + pill.descent()) / 2, pill)
        // which day it is
        label.color = Theme.FG2
        val d = day(time)
        if (columns) canvas.drawText(d, x - minOf(label.measureText(d) / 2, x), (top - gap) / 2f - (label.ascent() + label.descent()) / 2, label)
        else canvas.drawText(d, 0f, y - (label.ascent() + label.descent()) / 2, label)
        // the way back to now
        back.setEmpty()
        if (phone && !columns && !live) {
            val t = "Back to now"
            val bw = label.measureText(t) + UI.pf(60)
            if (width - bw > rect.right + UI.pf(20)) {
                back.set(width - bw - UI.pf(24), y - ph / 2, width - UI.pf(24), y + ph / 2)
                cell.color = 0xFF1C1F28.toInt()
                canvas.drawRoundRect(back, ph / 2, ph / 2, cell)
                line.color = LIVE_RED
                canvas.drawCircle(back.left + UI.pf(22), y, UI.pf(5), line)
                canvas.drawText(t, back.left + UI.pf(38), y - (label.ascent() + label.descent()) / 2, label)
            }
        }
    }
    private val back = RectF()

    private val dayOf = Calendar.getInstance()
    private fun day(ms: Long): String {
        fun of(t: Long): Int { dayOf.timeInMillis = t; return dayOf.get(Calendar.YEAR) * 1000 + dayOf.get(Calendar.DAY_OF_YEAR) }
        val now = System.currentTimeMillis()
        val d = of(ms)
        return when (d) {
            of(now) -> "Today"
            of(now + 24 * 60 * MIN) -> if (columns && phone) "Tmrw" else "Tomorrow"
            of(now - 24 * 60 * MIN) -> if (columns && phone) "Yest." else "Yesterday"
            else -> SimpleDateFormat(if (columns && phone) "EEE" else "EEE, MMM d", Locale.ENGLISH).format(ms)
        }
    }

    /** One channel's programmes. */
    private fun blocks(canvas: Canvas, r: Int, time: Long, now: Long) {
        val ch = channels[r]
        val ln = lane(r)
        val base = mark - ln.pos(time)
        val room = along
        val y = r * lane - off
        if (ln.l.isEmpty()) { plain(canvas, r, ch, -round * 2, room + round * 2, y, Guide.line(ch.id).ifEmpty { "Live all day" }, true); return }
        var i = ln.first(-base)
        while (i < ln.l.size && ln.a[i] + base < room) { one(canvas, r, ln.l[i], ln.a[i] + base, ln.b[i] + base, y, time, now); i++ }
        if (ln.b.last() + base < room) plain(canvas, r, ch, ln.b.last() + base, room + round * 2, y, "Not announced yet", false)
    }

    /** A block from [a] to [b] along the time, in the lane that begins at [y]: as much of it as is in view, with its own round corners. */
    private fun box(a: Float, b: Float, y: Float) {
        if (columns) rect.set(left + y + gap / 2, maxOf(top + a + gap / 2, top), left + y + lane - gap / 2, top + b - gap / 2)
        else rect.set(maxOf(left + a + gap / 2, left), top + y + gap / 2, left + b - gap / 2, top + y + lane - gap / 2)
    }

    /** How much of the block in [rect] is left before it is gone from view. */
    private fun leaving(): Float = ((if (columns) rect.height() else rect.width()) / (2 * round)).coerceIn(0f, 1f)

    /** A channel without a guide (or the part nobody announced yet): what it shows, all along. */
    private fun plain(canvas: Canvas, r: Int, ch: Live.Channel, a: Float, b: Float, y: Float, s: String, all: Boolean) {
        box(a, b, y)
        if (rect.right <= rect.left || rect.bottom <= rect.top) return
        val key: Any = if (all) ch else ch.id
        val k = soft(key, lit && r == row && sel == null, all)
        cell.color = mix(mix(LATER, tint(ch), k.c), Theme.FG, k.f)
        canvas.drawRoundRect(rect, round, round, cell)
        val w = if (columns) rect.width() else minOf(b - a - gap, most)
        val wd = words(key, s, 0L, 0L, "", w, lane)
        wd.title.paint.color = mix(if (all) Theme.FG2 else 0xFF6B7080.toInt(), Theme.BG, k.f)
        val x: Float
        val t: Float
        if (columns) { x = rect.left + padX; t = (if (all) top + mark + UI.pf(10) else rect.top + padY) }
        else { x = rect.left + padX; t = rect.centerY() - wd.title.height / 2f }
        through(canvas, 1f, k.f, x, t, x + wd.wide, t + wd.title.height)
        canvas.save()
        canvas.translate(x, t)
        wd.title.draw(canvas)
        canvas.restore()
    }

    private fun one(canvas: Canvas, r: Int, i: Guide.Item, a: Float, b: Float, y: Float, time: Long, now: Long) {
        val whole = b - a - gap
        box(a, b, y)
        val room = if (columns) rect.height() else rect.width()
        if (room <= 0f) return
        val wd = words(i, i.title, i.from, i.to, i.about, if (columns) rect.width() else whole, if (columns) whole else rect.height())
        val s = soft(i, lit && r == row && i === sel, i.from <= time && time < i.to)
        val gone = i.to <= now
        val th = small.textSize * 1.35f
        val tall = wd.title.height + th
        // the words: at the start of what is in view, and out with the end of their block, fading
        val need = if (columns) tall + 2 * padY else wd.wide + 2 * padX
        val k = if (room >= need - 1f) 1f else ((room / need - 0.22f) / 0.5f).coerceIn(0f, 1f)
        val x = if (columns) rect.left + padX else minOf(rect.left + padX, rect.right - padX - wd.wide)
        val t = if (columns) minOf(rect.top + padY, rect.bottom - padY - tall) else rect.centerY() - tall / 2f
        // the ground, and the picture of what the line crosses
        val art = if (s.c > 0f) art(i) else null
        var p = 0f
        if (art?.b != null) {
            p = minOf(1f, (frameAt - art.since).coerceAtLeast(0L) / 2.6e8f)
            if (p < 1f) moving = true
            p *= s.c
        }
        val out = leaving()
        // (a picture that is all there covers it: left out, or its colour would show as a rim)
        if (p < 1f || out < 1f) {
            cell.color = fade(mix(mix(mix(if (gone) GONE else LATER, tint(channels[r]), s.c), art?.ground ?: 0, p), Theme.FG, s.f * (1f - p)), out)
            canvas.drawRoundRect(rect, round, round, cell)
        }
        if (p > 0f && out == 1f) picture(canvas, art!!, p, s.f, if (columns) t + tall else x + wd.wide)
        val about = wd.about?.takeIf { p < 1f && t + tall + UI.pf(8) + it.height <= rect.bottom - padY / 2 }
        if (s.c > 0f) through(canvas, s.c, s.f, x, t, x + (if (about != null) maxOf(wd.wide, wd.aboutWide) else wd.wide), t + tall + (if (about != null) UI.pf(8) + about.height else 0f))
        if (k <= 0f) return
        val second = fade(mix(mix(if (gone) 0xFF4C515F.toInt() else 0xFF7F8596.toInt(), 0xFFCDD1DB.toInt(), s.c), 0xFF555B69.toInt(), s.f), k)
        small.color = second
        wd.title.paint.color = fade(mix(mix(if (gone) 0xFF686D7C.toInt() else 0xFFD3D6E0.toInt(), Color.WHITE, s.c), Theme.BG, s.f), k)
        canvas.save()
        if (k < 1f) canvas.clipRect(rect.left, rect.top, rect.right, rect.bottom)
        canvas.translate(x, t)
        if (columns) {
            // the time, the name, and what it is about
            canvas.drawText(wd.time, 0f, -small.ascent(), small)
            canvas.translate(0f, th)
            wd.title.draw(canvas)
            if (about != null) {
                about.paint.color = fade(mix(mix(if (gone) 0xFF414653.toInt() else 0xFF6C7283.toInt(), 0xFFB4B9C6.toInt(), s.c), 0xFF555B69.toInt(), s.f), k * (1f - p))
                canvas.translate(0f, wd.title.height + UI.pf(8))
                about.draw(canvas)
            }
        } else {
            wd.title.draw(canvas)
            canvas.drawText(wd.time, 0f, wd.title.height + UI.pf(3) - small.ascent(), small)
        }
        canvas.restore()
    }

    private fun channel(canvas: Canvas, r: Int) {
        val ch = channels[r]
        val g = logos.getOrPut(ch.id) { LiveLogo(ch, UI.px(260), true) { postInvalidateOnAnimation() }.also { post { it.load() } } }
        val y = r * lane - off
        if (columns) rect.set(left + y + gap / 2, 0f, left + y + lane - gap / 2, top - gap) else rect.set(0f, top + y + gap / 2, left - gap, top + y + lane - gap / 2)
        // (the channel the remote is on: its tile is lit)
        val s = soft(g, isFocused && r == row, false)
        cell.color = if (g.ground != 0) g.ground else mix(HEAD, 0xFF2C303C.toInt(), s.f)
        canvas.drawRoundRect(rect, round, round, cell)
        g.alone(canvas, rect, round)
        if (!g.there) {
            nameP.color = Theme.FG2
            val n = TextUtils.ellipsize(ch.name, nameP, rect.width() - UI.pf(16), TextUtils.TruncateAt.END).toString()
            canvas.drawText(n, rect.centerX() - nameP.measureText(n) / 2, rect.centerY() + nameP.textSize * 0.36f, nameP)
        }
    }

    // ------------------------------------------------------------------ the remote

    override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: android.graphics.Rect?) {
        super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
        invalidate()
    }

    override fun onKeyDown(code: Int, e: KeyEvent): Boolean {
        val later = if (columns) KeyEvent.KEYCODE_DPAD_DOWN else KeyEvent.KEYCODE_DPAD_RIGHT
        val earlier = if (columns) KeyEvent.KEYCODE_DPAD_UP else KeyEvent.KEYCODE_DPAD_LEFT
        val next = if (columns) KeyEvent.KEYCODE_DPAD_RIGHT else KeyEvent.KEYCODE_DPAD_DOWN
        val before = if (columns) KeyEvent.KEYCODE_DPAD_LEFT else KeyEvent.KEYCODE_DPAD_UP
        when (code) {
            next -> { if (row >= channels.size - 1) return true; row++; pick() }
            // (up from the first row, or from now, goes to what is above the guide)
            before -> {
                val out = leave
                // (held down on the way up, it stops at the first channel)
                if (row == 0) return if (out != null && !columns) { if (e.repeatCount == 0) out(); true } else columns
                row--
                pick()
            }
            KeyEvent.KEYCODE_PAGE_DOWN, KeyEvent.KEYCODE_CHANNEL_DOWN -> { row = minOf(channels.size - 1, row + 5).coerceAtLeast(0); pick() }
            KeyEvent.KEYCODE_PAGE_UP, KeyEvent.KEYCODE_CHANNEL_UP -> { row = maxOf(0, row - 5); pick() }
            later -> {
                val l = items(row)
                val i = Guide.indexAt(l, anchor)
                val n = l.getOrNull(if (l.getOrNull(i) === sel) i + 1 else i)
                if (n != null) { anchor = n.from; pick() }
                else if (l.isEmpty() && anchor < zero + 46 * 60 * MIN) { anchor += 30 * MIN; pick() }
            }
            earlier -> {
                val now = System.currentTimeMillis()
                val l = items(row)
                val i = Guide.indexAt(l, anchor)
                if (anchor > now) { anchor = maxOf(now, if (l.isEmpty()) anchor - 30 * MIN else l.getOrNull(i - 1)?.from ?: now); pick() }
                // (Kolnoa: on a channel with an archive, on into what was on before)
                else if (archive(channels[row]) > 0) {
                    val p = l.getOrNull((if (l.getOrNull(i)?.let { it.from <= anchor } == true) i else i) - 1)?.takeIf { it.from >= now - archive(channels[row]) && it.from >= zero }
                    if (p != null) { anchor = p.from; pick() } else return true
                } else return !columns
            }
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> {
                // (Kolnoa: a long OK is the menu, a short one chooses as it is let go)
                if (e.repeatCount == 1) { okHeld = true; channels.getOrNull(row)?.let { menu?.invoke(it, sel) } }
            }
            KeyEvent.KEYCODE_MENU, KeyEvent.KEYCODE_INFO -> { if (e.repeatCount == 0) channels.getOrNull(row)?.let { menu?.invoke(it, sel) }; return menu != null }
            else -> return super.onKeyDown(code, e)
        }
        return true
    }

    private var okHeld = false

    override fun onKeyUp(code: Int, e: KeyEvent): Boolean {
        if (code != KeyEvent.KEYCODE_DPAD_CENTER && code != KeyEvent.KEYCODE_ENTER && code != KeyEvent.KEYCODE_NUMPAD_ENTER) return super.onKeyUp(code, e)
        if (okHeld) { okHeld = false; return true }
        val ch = channels.getOrNull(row) ?: return true
        choose?.invoke(ch, sel) ?: open(ch)
        return true
    }

    // ------------------------------------------------------------------ the finger

    private val scroller = OverScroller(c)
    /** Which way this drag goes: 1 = through time, 2 = through the channels. */
    private var way = 0
    /** The channel under the finger: it is the one that moves exactly with it. */
    private var held = 0

    private val gestures = GestureDetector(c, object : GestureDetector.SimpleOnGestureListener() {
        override fun onDown(e: MotionEvent): Boolean {
            scroller.forceFinished(true)
            toAt = at
            toOff = off
            way = 0
            pulled = 0f
            fromTop = off < 1f
            held = laneAt(e.x, e.y).coerceIn(0, maxOf(0, channels.size - 1))
            return true
        }

        override fun onScroll(e1: MotionEvent?, e2: MotionEvent, dx: Float, dy: Float): Boolean {
            if (channels.isEmpty()) return true
            if (way == 0) way = if ((Math.abs(dx) > Math.abs(dy)) != columns) 1 else 2
            parent?.requestDisallowInterceptTouchEvent(true)
            val d = if ((way == 1) != columns) dx else dy
            if (way == 1) slide(lane(held).pos(timeOf(at)) + d)
            else {
                // (a pull that began on the first channel brings the whole guide down with it)
                if (leave != null && fromTop && !columns && (pulled > 0f || (off <= 0f && d < 0f))) {
                    pulled = maxOf(0f, pulled - d)
                    translationY = pulled * 0.5f
                    alpha = 1f - minOf(0.5f, pulled / UI.pf(700))
                } else shift(off + d)
            }
            postInvalidateOnAnimation()
            return true
        }

        override fun onFling(e1: MotionEvent?, e2: MotionEvent, vx: Float, vy: Float): Boolean {
            if (channels.isEmpty() || way == 0 || pulled > 0f) return true
            val v = -(if ((way == 1) != columns) vx else vy).toInt()
            if (way == 1) lane(held).let { l -> scroller.fling(l.pos(timeOf(at)).toInt(), 0, v, 0, l.pos(timeOf(0f)).toInt(), l.pos(timeOf(last)).toInt(), 0, 0) }
            else {
                scroller.fling(off.toInt(), 0, v, 0, 0, maxOff.toInt(), 0, 0)
                if (whole) {
                    // (it comes to rest on the last whole channel on its way)
                    val end = scroller.finalX / lane
                    val to = ((if (v > 0) Math.floor(end + 0.02) else Math.ceil(end - 0.02)).toFloat() * lane).coerceIn(0f, maxOff)
                    scroller.forceFinished(true)
                    if (v > 0 && to > off + 1f) scroller.fling(off.toInt(), 0, v, 0, off.toInt(), Math.round(to), 0, 0)
                    else if (v < 0 && to < off - 1f) scroller.fling(off.toInt(), 0, v, 0, Math.round(to), off.toInt(), 0, 0)
                    else { toOff = (((if (v > 0) Math.ceil(off / lane.toDouble()) else Math.floor(off / lane.toDouble())).toFloat()) * lane).coerceIn(0f, maxOff); frameAt = 0L; flung = true }
                }
            }
            postInvalidateOnAnimation()
            return true
        }

        override fun onSingleTapUp(e: MotionEvent): Boolean { tap(e.x, e.y, false); return true }
        override fun onLongPress(e: MotionEvent) {
            val m = menu
            val r = laneAt(e.x, e.y)
            if (m != null && (if (columns) e.y >= top else e.x >= left || true) && r in channels.indices) { m(channels[r], null); return }
            tap(e.x, e.y, true)
        }
    })

    /** How far the guide is pulled down past its first channel, and whether this drag began there. */
    private var pulled = 0f
    private var fromTop = false

    /** The finger is up after a pull: out of the guide, or back into place. */
    private fun letGo() {
        if (pulled <= 0f) return
        val out = pulled > UI.pf(110)
        pulled = 0f
        if (out) { translationY = 0f; alpha = 1f; leave?.invoke() }
        else animate().translationY(0f).alpha(1f).setDuration(200).start()
    }

    /** The line to where [p] is on the channel held. */
    private fun slide(p: Float) {
        at = min(lane(held).time(p)).coerceIn(0f, last)
        toAt = at
        follow = false
    }

    private fun shift(p: Float) {
        off = p.coerceIn(0f, maxOff)
        toOff = off
    }

    /** A short push already sent it to the next channel. */
    private var flung = false

    /** Let go: whole channels, and close to now the line goes back onto it. */
    private fun rest() {
        if (whole && !flung) settled(off).let { if (it != off) { toOff = it; frameAt = 0L; postInvalidateOnAnimation() } }
        flung = false
        if (!follow && Math.abs(toAt - nowMin()) < 4f) { follow = true; toAt = nowMin(); frameAt = 0L; postInvalidateOnAnimation() }
    }

    private fun laneAt(x: Float, y: Float) = Math.floor((((if (columns) x - left else y - top) + off) / lane).toDouble()).toInt()

    private fun tap(x: Float, y: Float, tell: Boolean) {
        if (!back.isEmpty && y < top && x > back.left - UI.pf(16)) { jump(0L); return }
        // (the corner and the strip with the time belong to no channel)
        if (if (columns) x < left else y < top) { if (columns && Math.abs(y - top - mark) < UI.pf(60)) jump(0L); return }
        val r = laneAt(x, y)
        val ch = channels.getOrNull(r) ?: return
        val now = System.currentTimeMillis()
        val head = if (columns) y < top else x < left
        val ln = lane(r)
        val p = (if (columns) y - top else x - left) - mark + ln.pos(timeOf(at))
        val i = if (head) null else ln.l.getOrNull(ln.first(p))?.takeIf { ln.a[ln.l.indexOf(it)] <= p }
        if (!tell && (head || i == null || (i.from <= now && now < i.to))) { open(ch); return }
        val a = ask
        if (a != null) { a(ch, i ?: Guide.at(ch.id) ?: return); return }
        row = r
        sel = i
        touched = true
        anchor = maxOf(now, i?.from ?: 0L)
        look(ch, i ?: Guide.at(ch.id))
        invalidate()
    }

    override fun computeScroll() {
        if (scroller.computeScrollOffset()) {
            if (way == 1) slide(scroller.currX.toFloat()) else shift(scroller.currX.toFloat())
            if (scroller.isFinished) { way = 0; rest() }
            postInvalidateOnAnimation()
        }
    }

    @Suppress("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        val took = gestures.onTouchEvent(e) || super.onTouchEvent(e)
        if ((e.actionMasked == MotionEvent.ACTION_UP || e.actionMasked == MotionEvent.ACTION_CANCEL) && scroller.isFinished) { way = 0; letGo(); rest() }
        return took
    }

    companion object {
        const val LIVE_RED = 0xFFE5323B.toInt()
        // the surfaces: what comes, what is over, what is on without a picture, and the channels' tiles
        private const val LATER = 0xFF14161D.toInt()
        private const val GONE = 0xFF0D0F14.toInt()
        private const val NOW = 0xFF252934.toInt()
        private const val HEAD = 0xFF181B23.toInt()
        /** How much of the next channel shows on a phone: up to where its words begin. */
        private const val PEEK = 24
    }
}
