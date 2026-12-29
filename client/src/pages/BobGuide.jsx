// The TV guide as BobTV draws it on the PC (BobTV desktop GuideGrid.kt, ported to a canvas): every programme gets the room its name
// needs; one line across all channels keeps them together, whatever it crosses runs at the time written on it, and its picture shows.
// The wheel goes up and down (Shift: sideways), dragging goes any way, the arrow keys too. A click on what is on watches it; Kolnoa's
// own: a past programme of a catch-up channel plays from its start, a later one can be recorded.
import { useEffect, useMemo, useRef, useState } from 'react';
import { C, FONT, hex, css, mix, fade, shade, clock, span, sized, loadImage, groundOf, bareOf, logoOf, drawLogo, roundRect } from '../lib/bob.js';

const MIN = 60_000;
const LATER = hex(C.LATER), GONE = hex(C.GONE), NOW = hex(C.NOW), HEAD = hex(C.HEAD), HOT_HEAD = hex(C.HOT_HEAD), LINE = hex(C.LINE);
const RED = hex(C.RED), BG = hex(C.BG), FG = hex(C.FG), WHITE = [1, 1, 1, 1];
const HEB = /[֐-׿]/;
const indexAt = (l, t) => { let a = 0, b = l.length; while (a < b) { const m = (a + b) >> 1; if (l[m].e <= t) a = m + 1; else b = m; } return a; };
export const nowIn = (l = [], t = Date.now()) => { const i = indexAt(l, t); return l[i] && l[i].s <= t ? l[i] : null; };

export const GuideWay = {
  get columns() { return localStorage.getItem('kolnoa:guideColumns') === '1'; },
  set columns(v) { localStorage.setItem('kolnoa:guideColumns', v ? '1' : '0'); },
};

function Drawing(channels, columns, epg, lines, back) {
  const p = (v) => v * 0.7;
  const g = {
    channels, columns, w: 0, h: 0,
    gap: p(8), round: p(14), padX: p(18), padY: p(14),
    left: p(columns ? 116 : 214), top: p(columns ? 112 : 60),
    perMin: columns ? 4.4 * 0.7 : 8 * 0.7,
    least: p(columns ? 136 : 244), most: p(columns ? 380 : 800), mark: p(columns ? 168 : 330),
    zero: (() => { const n = Date.now(); return n - (n % (30 * MIN)) - 60 * MIN - back; })(),
    at: 0, off: 0, toAt: 0, toOff: 0, follow: true, under: null, moving: false, frame: 0, step: 0,
    logos: new Map(), arts: new Map(), wanted: new Set(), softs: new Map(), told: new Map(), lanes: new Map(), widths: new Map(),
  };
  g.last = (g.zero + back + 49 * 60 * MIN - g.zero) / MIN;
  g.at = g.toAt = (Date.now() - g.zero) / MIN;
  const TITLE = `500 16.5px ${FONT}`, TITLE2 = `500 14.2px ${FONT}`, SMALL = `13.5px ${FONT}`, LABEL = `500 14.5px ${FONT}`, PILL = `700 14px ${FONT}`;
  const lineH = 20, smallH = 18;
  const cv = document.createElement('canvas').getContext('2d');
  const measure = (s, font) => { cv.font = font; return cv.measureText(s).width; };
  g.lane = () => (!columns ? p(108) : (g.w - g.left) / (Math.max(1, Math.round((g.w - g.left) / p(330) - 0.35)) + 0.35));
  g.along = () => (columns ? g.h - g.top : g.w - g.left);
  g.across = () => (columns ? g.w - g.left : g.h - g.top);
  g.maxOff = () => Math.max(0, channels.length * g.lane() - g.across() + p(16));
  g.min = (t) => (t - g.zero) / MIN;
  g.timeOf = (m) => g.zero + m * MIN;
  g.time = () => g.timeOf(g.at);
  g.live = () => Math.abs(g.time() - Date.now()) < 90_000;

  /** Wraps [s] in [room] px into at most [many] lines, an ellipsis at the end of the last when it doesn't fit. */
  function wrap(s, font, room, many, lh) {
    cv.font = font;
    const words = s.split(/\s+/), out = [];
    let cur = '', over = false;
    for (let i = 0; i < words.length; i++) {
      const t = cur ? cur + ' ' + words[i] : words[i];
      if (cv.measureText(t).width <= room || !cur) { cur = t; continue; }
      out.push(cur); cur = words[i];
      if (out.length === many) { over = true; cur = ''; break; }
    }
    if (cur) out.push(cur);
    let ls = out.slice(0, many);
    if (over || out.length > many || ls.some((l) => cv.measureText(l).width > room)) {
      over = true;
      const k = ls.length - 1;
      let l = ls[k];
      while (l.length > 1 && cv.measureText(l + '…').width > room) l = l.slice(0, -1);
      ls[k] = l + '…';
      ls = ls.map((x, i) => { if (i === k) return x; let y = x; while (y.length > 1 && cv.measureText(y).width > room) y = y.slice(0, -1); return y; });
    }
    return { lines: ls, font, lh, w: Math.max(0, ...ls.map((l) => cv.measureText(l).width)), h: ls.length * lh, over };
  }

  const wide = (name) => { if (!g.widths.has(name)) g.widths.set(name, measure(name, TITLE)); return g.widths.get(name); };
  /** The room a programme with this name can't do without: a long name has a longer block. */
  function need(name) {
    const n = wide(name);
    if (!columns) return n <= (g.least - g.gap - 2 * g.padX) * 1.6 ? g.least : Math.max(g.least, Math.min(g.mark, n * 0.6 + 2 * g.padX + g.gap));
    const ls = Math.ceil((n * 1.15) / (g.lane() - g.gap - 2 * g.padX));
    return Math.max(g.least, Math.min(g.mark, ls * lineH + smallH + 2 * g.padY + g.gap));
  }

  function Lane(l) {
    const a = new Float32Array(l.length), b = new Float32Array(l.length);
    let x = 0;
    for (let i = 0; i < l.length; i++) {
      if (i > 0) x += Math.max(0, Math.min(g.least, ((l[i].s - l[i - 1].e) / MIN) * g.perMin));
      a[i] = x;
      x += Math.max(need(l[i].t), Math.min(g.most, ((l[i].e - l[i].s) / MIN) * g.perMin));
      b[i] = x;
    }
    const part = (t, f, to) => (to <= f ? 0 : (t - f) / (to - f));
    const first = (x2) => { let m = 0, n = b.length; while (m < n) { const c = (m + n) >> 1; if (b[c] <= x2) m = c + 1; else n = c; } return m; };
    const pos = (t) => {
      if (!l.length) return ((t - g.zero) / MIN) * g.perMin;
      const i = indexAt(l, t);
      if (i === l.length) return b[i - 1] + ((t - l[i - 1].e) / MIN) * g.perMin;
      if (l[i].s <= t) return a[i] + (b[i] - a[i]) * part(t, l[i].s, l[i].e);
      if (i === 0) return a[0] - ((l[0].s - t) / MIN) * g.perMin;
      return b[i - 1] + (a[i] - b[i - 1]) * part(t, l[i - 1].e, l[i].s);
    };
    const time = (x2) => {
      if (!l.length) return g.zero + (x2 / g.perMin) * MIN;
      const i = first(x2);
      if (i === l.length) return l[i - 1].e + ((x2 - b[i - 1]) / g.perMin) * MIN;
      if (a[i] <= x2) return l[i].s + ((x2 - a[i]) / (b[i] - a[i])) * (l[i].e - l[i].s);
      if (i === 0) return l[0].s - ((a[0] - x2) / g.perMin) * MIN;
      if (a[i] <= b[i - 1]) return l[i].s;
      return l[i - 1].e + ((x2 - b[i - 1]) / (a[i] - b[i - 1])) * (l[i].s - l[i - 1].e);
    };
    return { l, a, b, pos, time, first };
  }
  g.laneOf = (r) => { const id = channels[r].id; if (!g.lanes.has(id)) g.lanes.set(id, Lane(epg[id] || [])); return g.lanes.get(id); };
  g.fresh = (e, ln) => { epg = e; lines = ln; g.lanes.clear(); g.told.clear(); };

  /** The channel watched last in the middle, the line on now. */
  g.place = (id) => {
    g.toOff = Math.max(0, Math.min(g.maxOff(), Math.max(0, channels.findIndex((c) => c.id === id)) * g.lane() - (g.across() - g.lane()) / 2));
    g.toAt = g.min(Date.now()); g.off = g.toOff; g.at = g.toAt;
  };
  g.jump = (time) => {
    const now = Date.now();
    g.follow = time <= now;
    g.toAt = Math.max(0, Math.min(g.last, g.min(Math.max(now, time))));
    if (Math.abs(g.toAt - g.at) > 150) g.at = g.toAt - Math.sign(g.toAt - g.at) * 90;
  };
  g.through = (m) => { g.follow = false; g.toAt = Math.max(0, Math.min(g.last, g.toAt + m)); };
  g.chans = (by) => { g.toOff = Math.max(0, Math.min(g.maxOff(), g.toOff + by)); };

  /** Which channel and programme is at (x, y) (null programme: the logo, or nothing known). */
  g.hit = (ox, oy) => {
    const x = columns ? ox - g.left : oy - g.top;
    if (x < 0 || (columns ? oy : ox) < 0) return null;
    const r = Math.floor((x + g.off) / g.lane());
    if (r < 0 || r >= channels.length) return null;
    const z = columns ? oy - g.top : ox - g.left;
    if (z < 0) return [r, null];
    const ln = g.laneOf(r), at0 = z - (g.mark - ln.pos(g.time())), i = ln.first(at0);
    return [r, ln.l[i] && ln.a[i] <= at0 ? ln.l[i] : null];
  };

  const tint = (ch) => { const a = g.logos.get(ch.id)?.accent; return a ? shade(a) : NOW; };
  const toward = (v, to) => { if (v === to) return v; const n = v + (to - v) * g.step; if (Math.abs(to - n) < 0.02) return to; g.moving = true; return n; };
  function soft(key, f, c) {
    let s = g.softs.get(key);
    if (!s) { s = { f: f ? 1 : 0, c: c ? 1 : 0 }; g.softs.set(key, s); }
    s.seen = g.frame; s.f = toward(s.f, f ? 1 : 0); s.c = toward(s.c, c ? 1 : 0);
    return s;
  }

  function words(key, name, from, to, more, bw, bh) {
    const full = Math.max(1, Math.floor(bw - 2 * g.padX));
    const old = g.told.get(key);
    if (old && old.room === full) return old;
    const room = Math.max(1, columns || from === 0 ? full : Math.min(full, Math.floor(g.mark - g.gap - 2 * g.padX)));
    if (g.told.size > 900) g.told.clear();
    const space = bh - 2 * g.padY - smallH;
    const many = !columns ? 2 : Math.max(2, Math.min(5, Math.floor(space / lineH)));
    let l = wrap(name, TITLE, room, many, lineH);
    if (l.over) l = wrap(name, TITLE2, room, many, 17.5);
    let time = null;
    if (from) { const s = span({ s: from, e: to }); time = { s: measure(s, SMALL) <= room ? s : clock(from) }; time.w = measure(time.s, SMALL); }
    const rest = Math.floor((space - l.h - p(8)) / smallH);
    const about = columns && rest >= 1 && more ? wrap(more, SMALL, room, Math.min(rest, 6), smallH) : null;
    const wd = { room: full, title: l, time, about, wide: Math.max(l.w, time?.w || 0), aboutWide: about?.w || 0 };
    g.told.set(key, wd);
    return wd;
  }

  const text = (x, s, font, color, X, Y) => {
    x.font = font; x.fillStyle = css(color); x.textBaseline = 'top';
    x.direction = HEB.test(s) ? 'rtl' : 'ltr'; x.textAlign = 'left';
    x.fillText(s, X, Y);
  };
  const block = (x, wl, color, X, Y) => wl.lines.forEach((l, i) => text(x, l, wl.font, color, X, Y + i * wl.lh + (wl.lh - 17) / 2));

  g.draw = (x, nanos) => {
    const dt = !g.frame || nanos - g.frame > 100 || nanos <= g.frame ? 0.016 : (nanos - g.frame) / 1000;
    g.step = 1 - Math.exp(-dt * 15);
    g.moving = false;
    if (g.follow) { const n = g.min(Date.now()); if (Math.abs(n - g.toAt) > 0.02) g.toAt = n; }
    if (g.at !== g.toAt || g.off !== g.toOff) {
      const k = 1 - Math.exp(-dt * 13);
      g.at += (g.toAt - g.at) * k; g.off += (g.toOff - g.off) * k;
      if (Math.abs(g.toAt - g.at) < 0.04) g.at = g.toAt;
      if (Math.abs(g.toOff - g.off) < 0.6) g.off = g.toOff;
      g.moving = true;
    }
    g.frame = nanos;
    const now = Date.now(), time = g.time();
    g.lineColor = g.live() ? RED : LINE;
    x.clearRect(0, 0, g.w, g.h);
    x.fillStyle = css(g.lineColor);
    if (columns) x.fillRect(g.left - g.gap, g.top + g.mark - 1, g.w - g.left + g.gap, 2);
    else x.fillRect(g.left + g.mark - 1, g.top - g.gap, 2, g.h - g.top + g.gap);
    if (channels.length) {
      const lane = g.lane();
      const a = Math.max(0, Math.min(channels.length - 1, Math.floor(g.off / lane)));
      const b = Math.max(a, Math.min(channels.length - 1, Math.floor((g.off + g.across()) / lane)));
      x.save(); x.beginPath();
      if (columns) x.rect(g.left, 0, g.w - g.left, g.top); else x.rect(0, g.top, g.left, g.h - g.top);
      x.clip(); for (let r = a; r <= b; r++) channel(x, r); x.restore();
      x.save(); x.beginPath(); x.rect(g.left, g.top, g.w - g.left, g.h - g.top); x.clip();
      for (let r = a; r <= b; r++) blocks(x, r, time, now);
      x.restore();
    }
    edges(x);
    clockLine(x, time, now);
    for (const [k, s] of g.softs) if (s.seen !== g.frame) g.softs.delete(k);
  };

  function edges(x) {
    const n = p(22), e = n * 2.4, k = Math.min(1, g.off / n), rest = Math.max(0, Math.min(1, (g.maxOff() - g.off) / n));
    const grad = (x1, y1, x2, y2, c1, c2) => { const gr = x.createLinearGradient(x1, y1, x2, y2); gr.addColorStop(0, c1); gr.addColorStop(1, c2); return gr; };
    const bg = css(BG), clear = css(fade(BG, 0));
    if (k > 0) {
      x.globalAlpha = k;
      if (columns) { x.fillStyle = grad(g.left, 0, g.left + n, 0, bg, clear); x.fillRect(g.left, 0, n, g.h); }
      else { x.fillStyle = grad(0, g.top, 0, g.top + n, bg, clear); x.fillRect(0, g.top, g.w, n); }
    }
    if (rest > 0) {
      x.globalAlpha = rest;
      if (columns) { x.fillStyle = grad(g.w - e, 0, g.w, 0, clear, bg); x.fillRect(g.w - e, 0, e, g.h); }
      else { x.fillStyle = grad(0, g.h - e, 0, g.h, clear, bg); x.fillRect(0, g.h - e, g.w, e); }
    }
    x.globalAlpha = 1;
  }

  function day(ms) {
    const of = (t) => new Date(t).toDateString(), now = Date.now();
    if (of(ms) === of(now)) return 'Today';
    if (of(ms) === of(now + 864e5)) return 'Tomorrow';
    if (of(ms) === of(now - 864e5)) return 'Yesterday';
    return new Date(ms).toLocaleDateString('en-GB', columns ? { weekday: 'short' } : { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function clockLine(x, time, now) {
    const live = g.lineColor === RED, s = clock(live ? now : time);
    const tw = measure(s, PILL), th = 16;
    const pw = tw + p(columns ? 18 : 26), ph = th + p(9);
    const X = columns ? (g.left - g.gap) / 2 : g.left + g.mark, Y = columns ? g.top + g.mark : (g.top - g.gap) / 2;
    x.fillStyle = css(g.lineColor); roundRect(x, X - pw / 2, Y - ph / 2, pw, ph, ph / 2); x.fill();
    text(x, s, PILL, live ? WHITE : BG, X - tw / 2, Y - th / 2 + 0.5);
    const dl = day(time), dw = measure(dl, LABEL);
    text(x, dl, LABEL, hex(C.FG2), columns ? Math.max(0, X - dw / 2) : 0, columns ? (g.top - g.gap) / 2 - 9 : Y - 9);
  }

  function blocks(x, r, time, now) {
    const ch = channels[r], ln = g.laneOf(r), base = g.mark - ln.pos(time), room = g.along(), y = r * g.lane() - g.off;
    if (!ln.l.length) { plain(x, r, ch, -g.round * 2, room + g.round * 2, y, lines?.[ch.id] || 'Live all day', true); return; }
    let i = ln.first(-base);
    while (i < ln.l.length && ln.a[i] + base < room) { one(x, r, ln.l[i], ln.a[i] + base, ln.b[i] + base, y, time, now); i++; }
    if (ln.b[ln.b.length - 1] + base < room) plain(x, r, ch, ln.b[ln.b.length - 1] + base, room + g.round * 2, y, 'Not announced yet', false);
  }

  const box = (a, b, y) => (columns
    ? { l: g.left + y + g.gap / 2, t: Math.max(g.top + a + g.gap / 2, g.top), r: g.left + y + g.lane() - g.gap / 2, b: g.top + b - g.gap / 2 }
    : { l: Math.max(g.left + a + g.gap / 2, g.left), t: g.top + y + g.gap / 2, r: g.left + b - g.gap / 2, b: g.top + y + g.lane() - g.gap / 2 });

  /** The line where it goes through the block [q]: over its picture, but not through its words ([z]). */
  function through(x, q, k, f, z) {
    const air = p(7);
    x.fillStyle = css(fade(g.lineColor === RED ? g.lineColor : mix(g.lineColor, hex('#8A90A0'), f), k));
    const bar = (x1, y1, x2, y2) => { if (x2 > x1 && y2 > y1) x.fillRect(x1, y1, x2 - x1, y2 - y1); };
    if (columns) {
      const Y = g.top + g.mark;
      if (Y <= q.t || Y >= q.b) return;
      if (Y > z.t - air && Y < z.b + air) { bar(q.l, Y - 1, z.l - air, Y + 1); bar(z.r + air, Y - 1, q.r, Y + 1); } else bar(q.l, Y - 1, q.r, Y + 1);
    } else {
      const X = g.left + g.mark;
      if (X <= q.l || X >= q.r) return;
      if (X > z.l - air && X < z.r + air) { bar(X - 1, q.t, X + 1, z.t - air); bar(X - 1, z.b + air, X + 1, q.b); } else bar(X - 1, q.t, X + 1, q.b);
    }
  }

  function plain(x, r, ch, a, b, y, what, all) {
    const q = box(a, b, y);
    if (q.r <= q.l || q.b <= q.t) return;
    const key = all ? ch : ch.id + ':later', u = g.under;
    const k = soft(key, !!u && u[0] === r && u[1] === null && all, all);
    x.fillStyle = css(mix(mix(LATER, tint(ch), k.c), FG, k.f)); roundRect(x, q.l, q.t, q.r - q.l, q.b - q.t, g.round); x.fill();
    const wd = words(key, what, 0, 0, '', columns ? q.r - q.l : Math.min(b - a - g.gap, g.most), g.lane());
    const X = q.l + g.padX, T = columns ? (all ? g.top + g.mark + p(10) : q.t + g.padY) : (q.t + q.b) / 2 - wd.title.h / 2;
    through(x, q, 1, k.f, { l: X, t: T, r: X + wd.wide, b: T + wd.title.h });
    block(x, wd.title, mix(all ? hex(C.FG2) : hex('#6B7080'), BG, k.f), X, T);
  }

  function one(x, r, i, a, b, y, time, now) {
    const whole = b - a - g.gap, q = box(a, b, y), room = columns ? q.b - q.t : q.r - q.l;
    if (room <= 0) return;
    const wd = words(i, i.t, i.s, i.e, i.d || '', columns ? q.r - q.l : whole, columns ? whole : q.b - q.t);
    const o = soft(i, g.under?.[1] === i, i.s <= time && time < i.e);
    const gone = i.e <= now, tall = wd.title.h + smallH;
    const needed = columns ? tall + 2 * g.padY : wd.wide + 2 * g.padX;
    const k = room >= needed - 1 ? 1 : Math.max(0, Math.min(1, (room / needed - 0.22) / 0.5));
    const X = columns ? q.l + g.padX : Math.min(q.l + g.padX, q.r - g.padX - wd.wide);
    const T = columns ? Math.min(q.t + g.padY, q.b - g.padY - tall) : (q.t + q.b) / 2 - tall / 2;
    let art = null, gr = 0;
    if (o.c > 0 && i.p) { art = g.arts.get(i.p) || null; if (!art) g.wanted.add(i.p); }
    if (art) { gr = Math.min(1, Math.max(0, performance.now() - art.since) / 260); if (gr < 1) g.moving = true; gr *= o.c; }
    const out = Math.max(0, Math.min(1, (columns ? q.b - q.t : q.r - q.l) / (2 * g.round)));
    x.fillStyle = css(fade(mix(mix(mix(gone ? GONE : LATER, tint(channels[r]), o.c), art?.ground || NOW, gr), FG, o.f), out));
    roundRect(x, q.l, q.t, q.r - q.l, q.b - q.t, g.round); x.fill();
    if (gr > 0 && out === 1 && art) picture(x, q, art, gr, o.f, columns ? T + tall : X + wd.wide);
    const about = wd.about && gr < 1 && T + tall + p(8) + wd.about.h <= q.b - g.padY / 2 ? wd.about : null;
    if (o.c > 0) through(x, q, o.c, o.f, { l: X, t: T, r: X + (about ? Math.max(wd.wide, wd.aboutWide) : wd.wide), b: T + tall + (about ? p(8) + about.h : 0) });
    if (k <= 0) return;
    const second = fade(mix(mix(gone ? hex('#4C515F') : hex('#7F8596'), hex('#CDD1DB'), o.c), hex('#555B69'), o.f), k);
    const first = fade(mix(mix(gone ? hex('#686D7C') : hex('#D3D6E0'), WHITE, o.c), BG, o.f), k);
    x.save(); x.beginPath(); x.rect(q.l, q.t, q.r - q.l, q.b - q.t); x.clip();
    if (columns) {
      if (wd.time) text(x, wd.time.s, SMALL, second, X, T + 1);
      block(x, wd.title, first, X, T + smallH);
      if (about) block(x, about, fade(mix(mix(gone ? hex('#414653') : hex('#6C7283'), hex('#B4B9C6'), o.c), hex('#555B69'), o.f), k * (1 - gr)), X, T + tall + p(8));
    } else {
      block(x, wd.title, first, X, T);
      if (wd.time) text(x, wd.time.s, SMALL, second, X, T + wd.title.h + p(2) + 1);
    }
    x.restore();
  }

  /** The programme's picture at the end of its block that is in view, running out before the words end. */
  function picture(x, q, a, k, f, wordsEnd) {
    let pw, ph, X, Y;
    if (columns) { pw = q.r - q.l; ph = (pw * 9) / 16; X = q.l; Y = Math.min(q.b, g.h) - ph; }
    else { ph = q.b - q.t; pw = (ph * 16) / 9; X = Math.min(q.r, g.w) - pw; Y = q.t; }
    const bw = a.b.naturalWidth || a.b.width, bh = a.b.naturalHeight || a.b.height, z = Math.max(pw / bw, ph / bh);
    const from = columns ? Y : X, long = Math.max((columns ? ph : pw) * 0.62, (wordsEnd - from) / 0.46);
    const veil = (c) => {
      const gr = columns ? x.createLinearGradient(0, from, 0, from + long) : x.createLinearGradient(from, 0, from + long, 0);
      [[0, 1], [0.32, 0.95], [0.6, 0.66], [0.82, 0.26], [1, 0.07]].forEach(([s, al]) => gr.addColorStop(s, css(fade(c, al))));
      return gr;
    };
    x.save();
    roundRect(x, q.l, q.t, q.r - q.l, q.b - q.t, g.round); x.clip();
    x.beginPath(); x.rect(X, Y, pw, ph); x.clip();
    x.globalAlpha = k;
    x.drawImage(a.b, X + (pw - bw * z) / 2, Y + (ph - bh * z) * 0.35, bw * z, bh * z);
    x.fillStyle = veil(a.ground); x.fillRect(X, Y, pw, ph);
    if (f > 0) { x.globalAlpha = f * k; x.fillStyle = veil(FG); x.fillRect(X, Y, pw, ph); }
    x.restore();
  }

  function channel(x, r) {
    const ch = channels[r], y = r * g.lane() - g.off;
    const q = columns ? { l: g.left + y + g.gap / 2, t: 0, r: g.left + y + g.lane() - g.gap / 2, b: g.top - g.gap } : { l: 0, t: g.top + y + g.gap / 2, r: g.left - g.gap, b: g.top + y + g.lane() - g.gap / 2 };
    const o = soft(ch.logo + ':' + ch.id, g.under?.[0] === r, false);
    const lg = g.logos.get(ch.id), w = q.r - q.l, h = q.b - q.t;
    x.fillStyle = css(lg?.ground || mix(HEAD, HOT_HEAD, o.f)); roundRect(x, q.l, q.t, w, h, g.round); x.fill();
    const b = lg?.img;
    if (!b) {
      x.save(); x.beginPath(); x.rect(q.l + 8, q.t, w - 16, h); x.clip();
      const s = ch.name, sw = measure(s, LABEL);
      text(x, s, LABEL, hex(C.FG2), q.l + Math.max(8, (w - sw) / 2), (q.t + q.b) / 2 - 9);
      x.restore();
      return;
    }
    const bw = b.naturalWidth || b.width, bh = b.naturalHeight || b.height;
    const k = lg.whole ? Math.max(w / bw, h / bh) : lg.ground ? Math.min(w / bw, h / bh) : Math.min(Math.sqrt((w * h * 0.21) / (bw * bh)), (w * 0.68) / bw, (h * 0.54) / bh);
    x.save(); roundRect(x, q.l, q.t, w, h, g.round); x.clip();
    x.imageSmoothingQuality = 'high';
    x.drawImage(b, (q.l + q.r) / 2 - (bw * k) / 2, (q.t + q.b) / 2 - (bh * k) / 2, bw * k, bh * k);
    x.restore();
  }
  return g;
}

/** The guide itself: [look] with what the pointer is on, [open] on a click. */
export function GuideGrid({ channels, columns, epg, lines, back = 0, lastId, jump, onStands, look, open, onEnter }) {
  const ref = useRef(), wrapRef = useRef();
  const g = useMemo(() => Drawing(channels, columns, epg, lines, back), [channels, columns, back]);
  const wake = useRef(() => {});
  useEffect(() => { g.fresh(epg, lines); wake.current(); }, [epg, lines]);
  useEffect(() => { if (jump?.[1]) { g.jump(jump[0]); wake.current(); } }, [jump]);
  useEffect(() => {
    const cvs = ref.current, x = cvs.getContext('2d');
    let raf = 0, rest = 0, placed = false, alive = true;
    const loop = (t) => {
      raf = 0;
      x.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      g.draw(x, t);
      onStands?.(Math.floor(g.time() / MIN) * MIN, g.live());
      if (g.moving) rest = 0; else rest++;
      if (rest < 3) raf = requestAnimationFrame(loop);
    };
    wake.current = () => { rest = 0; if (!raf && alive) raf = requestAnimationFrame(loop); };
    const size = () => {
      const r = wrapRef.current.getBoundingClientRect();
      g.w = r.width; g.h = r.height;
      cvs.width = Math.round(r.width * devicePixelRatio); cvs.height = Math.round(r.height * devicePixelRatio);
      cvs.style.width = r.width + 'px'; cvs.style.height = r.height + 'px';
      g.lanes.clear(); g.told.clear();
      if (!placed) { placed = true; g.place(lastId); } else g.chans(0);
      wake.current();
    };
    const ro = new ResizeObserver(size); ro.observe(wrapRef.current);
    const minute = setInterval(() => wake.current(), 20_000);
    // the logos, then the pictures of what the line crosses once it rests
    channels.forEach((ch) => ch.logo && bareOf(ch.logo).then((l) => { if (l && alive) { g.logos.set(ch.id, l); wake.current(); } }));
    const pics = setInterval(() => {
      if (Math.abs(g.toAt - g.at) > 30 || !g.wanted.size) return;
      const l = [...g.wanted]; g.wanted.clear();
      for (const p of l) if (!g.arts.has(p)) {
        g.arts.set(p, null);
        loadImage(sized(p, 480, 270)).then((im) => { if (im && alive) { g.arts.set(p, { b: im.img, ground: im.readable ? groundOf(im.img) : NOW, since: performance.now() }); wake.current(); } });
      }
    }, 120);
    return () => { alive = false; ro.disconnect(); clearInterval(minute); clearInterval(pics); cancelAnimationFrame(raf); };
  }, [g]);
  // (arts.get returns null while one loads: the drawing waits for it without asking again)
  const drag = useRef(null);
  const point = (e) => { const r = ref.current.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const hover = (o) => {
    const n = o && g.hit(...o);
    if (n?.[0] === g.under?.[0] && n?.[1] === g.under?.[1]) return;
    g.under = n;
    ref.current.style.cursor = n && (!n[1] || n[1].s <= Date.now()) ? 'pointer' : 'default';
    if (n) look(channels[n[0]], n[1] || nowIn(epg[channels[n[0]].id]));
    wake.current();
  };
  const onKey = (e) => {
    const t = columns ? 45 : 30, lane = g.lane();
    const fn = {
      ArrowDown: () => (columns ? g.through(t) : g.chans(lane)), ArrowUp: () => (columns ? g.through(-t) : g.chans(-lane)),
      ArrowRight: () => (columns ? g.chans(lane) : g.through(t)), ArrowLeft: () => (columns ? g.chans(-lane) : g.through(-t)),
      PageDown: () => g.chans(g.across() * 0.8), PageUp: () => g.chans(-g.across() * 0.8), Home: () => g.jump(0),
    }[e.key];
    if (fn) { e.preventDefault(); fn(); wake.current(); }
  };
  return (
    <div className="bob-grid" ref={wrapRef}>
      <canvas ref={ref} tabIndex={0} autoFocus onKeyDown={onKey}
        onWheel={(e) => {
          const side = e.deltaX || (e.shiftKey ? e.deltaY : 0), s = Math.sign(side || e.deltaY) * Math.min(3, Math.abs(side || e.deltaY) / 40);
          if (side) { columns ? g.chans(s * g.lane() * 0.8) : g.through(s * 30); } else if (columns) g.through(s * 30); else g.chans(s * g.lane() * 1.5);
          wake.current();
        }}
        onPointerLeave={() => hover(null)} onPointerEnter={() => onEnter?.()}
        onPointerDown={(e) => { if (e.button !== 0) return; const o = point(e); drag.current = { from: o, last: o, way: 0, held: g.hit(...o)?.[0] || 0 }; ref.current.setPointerCapture(e.pointerId); ref.current.focus(); }}
        onPointerMove={(e) => {
          const o = point(e), d = drag.current;
          if (d && (d.way || Math.hypot(o[0] - d.from[0], o[1] - d.from[1]) > 7)) {
            const by = [o[0] - d.last[0], o[1] - d.last[1]];
            if (!d.way) d.way = (Math.abs(o[0] - d.from[0]) > Math.abs(o[1] - d.from[1])) !== columns ? 1 : 2;
            if (d.way === 1) { const ln = g.laneOf(d.held); g.follow = false; g.at = g.toAt = Math.max(0, Math.min(g.last, g.min(ln.time(ln.pos(g.time()) - (columns ? by[1] : by[0]))))); }
            else { g.off = g.toOff = Math.max(0, Math.min(g.maxOff(), g.off - (columns ? by[0] : by[1]))); }
            d.last = o; wake.current();
          } else hover(o);
        }}
        onPointerUp={(e) => {
          const d = drag.current; drag.current = null;
          if (d && !d.way) { const n = g.hit(...point(e)); if (n) open(channels[n[0]], n[1]); }
        }}
      />
    </div>
  );
}

/** The picture of the programme looked at, running out into the page at its left and lower edge. */
export function GuideArt({ pic, className = 'bob-art' }) {
  const [shown, setShown] = useState([]); // [{ src, k }]
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      if (!pic) return setShown((s) => s.map((x) => ({ ...x, out: true })));
      const src = sized(pic, 960, 540);
      loadImage(src).then((l) => live && l && setShown((s) => [...s.slice(-1).map((x) => ({ ...x, out: true })), { src, k: Date.now() }]));
    }, 170);
    return () => { live = false; clearTimeout(t); };
  }, [pic]);
  return <div className={className}>{shown.map((x) => <img key={x.k} src={x.src} alt="" className={x.out ? 'out' : ''} referrerPolicy="no-referrer" />)}</div>;
}

/** A logo on its field, in the logo's own colours (BobTV LiveUi.kt logo()). */
export function BobLogo({ src, round = 0, name, className = 'bob-logo' }) {
  const ref = useRef();
  const [l, setL] = useState(undefined);
  useEffect(() => { let live = true; src ? logoOf(src).then((x) => live && setL(x)) : setL(null); return () => { live = false; }; }, [src]);
  useEffect(() => {
    const cv = ref.current; if (!cv) return;
    const draw = () => {
      const r = cv.getBoundingClientRect(); if (!r.width) return;
      cv.width = Math.round(r.width * devicePixelRatio); cv.height = Math.round(r.height * devicePixelRatio);
      const x = cv.getContext('2d'); x.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
      drawLogo(x, l, 0, 0, r.width, r.height, round);
    };
    draw();
    const ro = new ResizeObserver(draw); ro.observe(cv);
    return () => ro.disconnect();
  }, [l, round]);
  return <span className={className}><canvas ref={ref} />{l === null && <b>{name}</b>}</span>;
}

