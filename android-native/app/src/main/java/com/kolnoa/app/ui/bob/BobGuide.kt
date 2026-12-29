package com.kolnoa.app.ui.bob

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import android.view.View
import java.util.Calendar

// From BobTV's GuideUi.kt: clocks, the big picture of the programme looked at, which way the guide goes, the times it jumps to.

private const val MIN = 60_000L

/** "22:30", as clocks are read here. */
fun clock(ms: Long): String {
    val c = Calendar.getInstance()
    c.timeInMillis = ms
    val h = c.get(Calendar.HOUR_OF_DAY)
    val m = c.get(Calendar.MINUTE)
    return (if (h < 10) "0" else "") + h + (if (m < 10) ":0" else ":") + m
}

/** "22:30 – 23:45" */
fun span(i: Guide.Item): String = clock(i.from) + " \u2013 " + clock(i.to)

/**
 * The picture of the programme looked at, large: it runs out into [ground] at its lower edge ([side]: and at its left, with some shade
 * on top for what lies over it). Another one takes over softly.
 */
class GuideArt(c: Context, private val ground: Int, private val side: Boolean) : View(c) {
    private var want = ""
    private var now: Bitmap? = null
    private var was: Bitmap? = null
    private var since = 0L
    private val img = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val low = Paint()
    private val beside = Paint()
    private val over = Paint()
    private val at = RectF()
    private val soon = Runnable {
        val p = want
        if (p.isEmpty()) take(null) else Images.load(Guide.sized(p, 960, 540), if (width > 0) width else UI.px(800)) { b -> if (p == want) take(b) }
    }

    /** [pic]: a programme's picture ("" = it has none). The remote passes over many, the one it rests on is fetched. */
    fun show(pic: String) {
        if (pic == want) return
        want = pic
        removeCallbacks(soon)
        postDelayed(soon, if (now == null) 0L else 170L)
    }

    private fun take(b: Bitmap?) {
        if (b === now) return
        was = now
        now = b
        since = System.nanoTime()
        invalidate()
    }

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) {
        fun c(k: Float) = (ground and 0xFFFFFF) or ((255 * k).toInt() shl 24)
        val soft = intArrayOf(c(0f), c(0.24f), c(0.72f), c(1f))
        low.shader = LinearGradient(0f, h * 0.34f, 0f, h.toFloat(), soft, floatArrayOf(0f, 0.36f, 0.74f, 1f), Shader.TileMode.CLAMP)
        beside.shader = LinearGradient(w * 0.7f, 0f, 0f, 0f, soft, floatArrayOf(0f, 0.36f, 0.74f, 1f), Shader.TileMode.CLAMP)
        over.shader = LinearGradient(0f, 0f, 0f, h * 0.42f, c(0.62f), c(0f), Shader.TileMode.CLAMP)
    }

    override fun onDraw(canvas: Canvas) {
        // (it is larger than its frame, and the page lets its parts draw beyond theirs)
        canvas.clipRect(0f, 0f, width.toFloat(), height.toFloat())
        val k = ((System.nanoTime() - since) / 3.2e8f).coerceIn(0f, 1f)
        was?.let { put(canvas, it, if (now == null) 1f - k else 1f) }
        now?.let { put(canvas, it, k) }
        if (k < 1f) postInvalidateOnAnimation() else was = null
        val w = width.toFloat()
        val h = height.toFloat()
        if (now == null && was == null) return
        canvas.drawRect(0f, 0f, w, h, low)
        if (side) { canvas.drawRect(0f, 0f, w, h, over); canvas.drawRect(0f, 0f, w, h, beside) }
    }

    private fun put(canvas: Canvas, b: Bitmap, k: Float) {
        if (k <= 0f) return
        val z = maxOf(width / b.width.toFloat(), height / b.height.toFloat())
        val x = (width - b.width * z) / 2f
        val y = (height - b.height * z) * 0.25f
        at.set(x, y, x + b.width * z, y + b.height * z)
        img.alpha = (255 * k).toInt()
        canvas.drawBitmap(b, null, at, img)
    }
}

/** Which way the guide is laid out on this device: channels side by side and time down, or channels down and time across. */
object GuideWay {
    private fun prefs(c: Context) = c.getSharedPreferences("player", Context.MODE_PRIVATE)
    fun columns(c: Context) = prefs(c).getBoolean("guideColumns", false)
    fun set(c: Context, v: Boolean) = prefs(c).edit().putBoolean("guideColumns", v).apply()
}

/** The times the guide jumps to: now, tonight at nine and tomorrow at nine. */
fun guideTimes(): List<Pair<String, Long>> {
    fun nine(days: Int) = Calendar.getInstance().let { it.add(Calendar.DAY_OF_YEAR, days); it.set(Calendar.HOUR_OF_DAY, 21); it.set(Calendar.MINUTE, 0); it.set(Calendar.SECOND, 0); it.set(Calendar.MILLISECOND, 0); it.timeInMillis }
    val tonight = nine(0)
    return listOf("Now" to 0L) + (if (tonight > System.currentTimeMillis()) listOf("Tonight" to tonight) else emptyList()) + ("Tomorrow" to nine(1))
}

/** Which of [to] (0 = now) the guide stands on when its line is at [t]; -1: none of them. */
fun guideTimeAt(to: List<Long>, t: Long, live: Boolean): Int = if (live) to.indexOf(0L) else to.indexOfFirst { it != 0L && Math.abs(it - t) < 25 * MIN }

