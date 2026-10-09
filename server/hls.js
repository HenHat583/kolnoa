// Minimal HLS client used by the recorder and the DVR buffer: playlist parsing, variant choice, AES-128 segments.
import crypto from 'node:crypto';

const attrList = (s) => Object.fromEntries([...s.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)].map((m) => [m[1], m[2].replace(/^"|"$/g, '')]));
const abs = (uri, base) => new URL(uri, base).href;

export const isPlaylist = (text) => text.trimStart().startsWith('#EXTM3U');

// Highest-bandwidth variant (video renditions in IPTV masters are muxed TS / fMP4).
export function pickVariant(master, base) {
  const lines = master.split(/\r?\n/);
  let best = null;
  lines.forEach((l, i) => {
    if (!l.startsWith('#EXT-X-STREAM-INF:')) return;
    const a = attrList(l.slice(18));
    const uri = lines.slice(i + 1).find((x) => x.trim() && !x.startsWith('#'));
    const bw = +a['BANDWIDTH'] || 0;
    if (uri && (!best || bw > best.bw)) best = { bw, url: abs(uri.trim(), base), audioGroup: a['AUDIO'] };
  });
  // A separate audio rendition would need muxing (ffmpeg); IPTV streams almost never do this.
  if (best?.audioGroup && new RegExp(`#EXT-X-MEDIA:[^\\n]*TYPE=AUDIO[^\\n]*GROUP-ID="${best.audioGroup}"[^\\n]*URI=`).test(master)) best.separateAudio = true;
  return best;
}

export function parseMedia(text, base) {
  const out = { targetDuration: 6, mediaSequence: 0, segments: [], endList: false, map: null };
  let key = null, dur = 0, seq = null, map = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    if (l.startsWith('#EXT-X-TARGETDURATION:')) out.targetDuration = +l.split(':')[1] || 6;
    else if (l.startsWith('#EXT-X-MEDIA-SEQUENCE:')) out.mediaSequence = +l.split(':')[1] || 0;
    else if (l.startsWith('#EXT-X-KEY:')) {
      const a = attrList(l.slice(11));
      key = a.METHOD === 'NONE' ? null : { method: a.METHOD, uri: a.URI && abs(a.URI, base), iv: a.IV };
    } else if (l.startsWith('#EXT-X-MAP:')) map = abs(attrList(l.slice(11)).URI, base);
    else if (l.startsWith('#EXTINF:')) dur = parseFloat(l.slice(8)) || 0;
    else if (l === '#EXT-X-ENDLIST') out.endList = true;
    else if (!l.startsWith('#')) {
      seq = seq == null ? out.mediaSequence : seq + 1;
      out.segments.push({ seq, uri: abs(l, base), duration: dur, key, map });
      if (map) out.map = map;
      dur = 0;
    }
  }
  return out;
}

export const ivFor = (seg) => (seg.key?.iv ? Buffer.from(seg.key.iv.replace(/^0x/i, '').padStart(32, '0'), 'hex')
  : Buffer.from(seg.seq.toString(16).padStart(32, '0'), 'hex'));

export function decrypt(data, keyBytes, iv) {
  const d = crypto.createDecipheriv('aes-128-cbc', keyBytes, iv);
  return Buffer.concat([d.update(data), d.final()]);
}

export function client(headers = {}) {
  const keys = new Map();
  const get = async (url, signal) => {
    const r = await fetch(url, { headers, signal, redirect: 'follow' });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status });
    return r;
  };
  return {
    get,
    text: async (url, signal) => { const r = await get(url, signal); return { text: await r.text(), url: r.url }; },
    bytes: async (url, signal) => Buffer.from(await (await get(url, signal)).arrayBuffer()),
    // Segment bytes, decrypted when the playlist says AES-128.
    segment: async (seg, signal) => {
      let data = Buffer.from(await (await get(seg.uri, signal)).arrayBuffer());
      if (seg.key?.method === 'AES-128') {
        if (!keys.has(seg.key.uri)) keys.set(seg.key.uri, Buffer.from(await (await get(seg.key.uri, signal)).arrayBuffer()));
        data = decrypt(data, keys.get(seg.key.uri), ivFor(seg));
      } else if (seg.key) throw new Error(`unsupported encryption ${seg.key.method}`);
      return data;
    },
  };
}

// Resolves a channel URL to its media playlist (or null for a plain TS/HTTP stream).
export async function resolveMedia(url, http, signal) {
  const r = await http.get(url, signal);
  const type = r.headers.get('content-type') || '';
  if (!/mpegurl/i.test(type) && !/\.m3u8?(\?|$)/i.test(r.url)) {
    // Peek: some servers send playlists as text/plain or octet-stream.
    const reader = r.body.getReader();
    const { value } = await reader.read();
    reader.cancel().catch(() => {});
    if (!value || !isPlaylist(Buffer.from(value).toString('latin1'))) return null;
    return resolveMedia(r.url, http, signal);
  }
  const text = await r.text();
  if (!/#EXT-X-STREAM-INF/.test(text)) return { url: r.url };
  const v = pickVariant(text, r.url);
  if (!v) throw new Error('empty HLS master playlist');
  return { url: v.url, separateAudio: v.separateAudio };
}

export const sleep = (ms, signal) => new Promise((res) => {
  const done = () => { clearTimeout(t); signal?.removeEventListener('abort', done); res(); }; // no listener left behind per poll
  const t = setTimeout(done, ms);
  signal?.addEventListener('abort', done, { once: true });
});
