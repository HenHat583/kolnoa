// Machine translation of subtitle cues into Hebrew (or another language), for titles that have no subtitles in it.
// Google's free web endpoint: one request takes many lines and answers line for line.
const NIQQUD = /[֑-ׇ]/g; // vowel points it sometimes adds ("בַּיִת"); subtitles never have them

async function batch(texts, to) {
  const body = new URLSearchParams();
  for (const t of texts) body.append('q', t);
  const r = await fetch(`https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=${to}`, {
    method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
  });
  if (!r.ok) throw new Error(`translate ${r.status}`);
  const d = await r.json();
  // One text: a bare string (or [text, lang]); several: an array of those.
  const list = texts.length === 1 ? [d] : d;
  return list.map((x) => (Array.isArray(x) ? x[0] : x));
}

/** Cues [{start, end, text}] with their text translated (times untouched). ~100 lines a request, 4 at a time. */
export async function translateCues(cues, to = 'iw') {
  const groups = [];
  for (let i = 0, len = 0, g = []; i < cues.length; i++) {
    g.push(i); len += cues[i].text.length;
    if (g.length >= 100 || len > 4000 || i === cues.length - 1) { groups.push(g); g = []; len = 0; }
  }
  const out = cues.map((c) => ({ ...c }));
  for (let i = 0; i < groups.length; i += 4) {
    await Promise.all(groups.slice(i, i + 4).map(async (g) => {
      const t = await batch(g.map((k) => cues[k].text), to);
      g.forEach((k, j) => { if (typeof t[j] === 'string') out[k].text = t[j].replace(NIQQUD, ''); });
    }));
  }
  return out;
}
