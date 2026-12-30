// Machine translation of subtitle cues into Hebrew, for titles that have no Hebrew subtitles made by people.
// The viewer's own translation API keys (Settings: any LLM provider, told by the key, server/providers.js; or DeepL), the
// first that works, with the native-Hebrew subtitle translator prompt of Hen's translate addon; Google's free web
// endpoint when there is no key or every key fails.
// A file is translated in big chunks from where the viewer is first (the first chunk is small, so Hebrew shows within
// seconds), the rest fills in behind; finished translations by a key are kept on disk (the subtitle cache, counted apart).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA } from './paths.js';
import { isLocalUrl, engineNoRealSubs, inRounds } from './subtitle-quota.js';
import { chat, deepl, isLlm, modelOf, PROVIDERS } from './providers.js';

const NIQQUD = /[֑-ׇ]/g; // vowel points machine translators sometimes add ("בַּיִת"); subtitles never have them
const FALLBACK_MODEL = 'gemini-2.5-flash-lite'; // Gemini's free tier: its own (small) quota when flash is busy
const FIRST = 20, CHUNK = 220; // lines: a fast first chunk, then 2 requests for the rest of a ~400-line episode
const DIR = path.join(DATA, 'subtitle-cache', 'he-auto'), KEEP = 20;

// ---- free fallback: Google's web endpoint, one request takes many lines and answers line for line
async function google(texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += 100) {
    const part = texts.slice(i, i + 100), body = new URLSearchParams();
    for (const t of part) body.append('q', t);
    const r = await fetch('https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=iw', {
      method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) throw new Error(`translate ${r.status}`);
    const d = await r.json();
    out.push(...(part.length === 1 ? [d] : d).map((x) => (Array.isArray(x) ? x[0] : x)));
  }
  return out;
}

// ---- LLMs: the prompt of Hen's translate addon (stremio-translate-subtitle-by-geanpn translateProvider.js)
const PERSONA = 'You are a world-class native-Hebrew subtitle translator with 15+ years of professional and fansub experience: deep command of on-screen dialogue, subtext, wordplay, emotion, pacing and localization nuance. You are equally fluent in anime conventions (honorifics, otaku slang, shonen/seinen/slice-of-life/isekai/romcom/psychological dialogue patterns, onomatopoeia, Japanese cultural references) and in live-action drama, crime, comedy, sci-fi, fantasy, period pieces, sitcoms and procedurals from any country, including their dialects, registers and legal/medical/police/military/religious terminology.';
const GUIDELINES = `Translation guidelines:
${PERSONA}
- This is one chunk of a larger episode/movie. Keep character names, terminology, recurring phrases and catchphrases consistent with how they would naturally appear elsewhere in the same work.
- Convey meaning naturally — never translate word-for-word. Idioms, slang, jokes, sarcasm and irony become natural Hebrew equivalents that land the same way; if a phrase doesn't work literally, translate the effect, not the words.
- Proper nouns (character names, places, named techniques, abilities, ranks, organizations): transliterate them consistently into Hebrew or keep the widely-known original form. Never translate them literally.
- Match each speaker's tone, register and personality (casual, formal, angry, playful, professional, crude, etc.). Match the strength of profanity/slang to what a native Hebrew audience would expect — don't over-soften or overdo it.
- If this is anime: keep honorifics (-kun, -chan, -senpai, -sama, etc.) either naturally localized or transliterated when they matter to character dynamics, and keep Japanese-origin terms, attack/technique names and onomatopoeia consistent. Don't strip the show's Japanese feel.
- If this is NOT anime: do not introduce Japanese honorifics, anime fansub style or otaku slang that isn't present in the source. Preserve the show's own cultural setting (American, British, Korean, etc.) and register (street, legal, military, clergy, academic, period). If a character has an accent or dialect, convey their voice through natural word choice, not by caricaturing the accent.
- Infer speaker and addressee gender from context and use correctly gendered Hebrew verbs/adjectives. Use natural Hebrew punctuation and phrasing — avoid stiff, literal "translationese."
- Keep subtitles concise and readable on screen (ideally up to 2 short lines); preserve the line breaks (\\n) inside each entry.
- Before finalizing, mentally re-check each translation against the original: fix awkward phrasing, inconsistent terminology, overly literal lines, or anything too long to read comfortably.
- Never merge, split, add or drop entries.`;

async function llm(texts, c, title) {
  const context = title ? `The dialogue is from "${title}".` : '';
  const prompt = `Translate each subtitle in the "texts" array of the JSON object below into natural, fluent Hebrew. ${context}\n\n${GUIDELINES}\n\n**Output requirements:**\n- Valid JSON object with the same structure as the input: {"texts": [{"index": <original index>, "text": "<Hebrew translation>"}]}\n- Exactly ${texts.length} elements, indices 0 to ${texts.length - 1}\n\nInput:\n${JSON.stringify({ texts: texts.map((text, index) => ({ index, text })) })}\n`;
  const ask = async (model) => {
    const text = await chat({ ...c, model }, prompt);
    // Answers without JSON mode (Claude, some custom servers) may wrap the object in prose or a code fence.
    const got = (JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)).texts || []).map((x) => (typeof x === 'string' ? { text: x } : x));
    // By index when the indices are the ones asked for (some answers count from 1), else in order when the count matches.
    const byIndex = new Map(got.map((x) => [Number(x.index), x.text]));
    let list = texts.map((_, i) => byIndex.get(i));
    if (list.some((t) => typeof t !== 'string') && got.length === texts.length) list = got.map((x) => x.text);
    // A line or two missing from a big chunk: those are asked again (viaKey), not the whole chunk.
    const missing = list.filter((t) => typeof t !== 'string').length;
    if (missing > Math.max(2, texts.length / 10)) throw new Error(`${c.provider} answered ${got.length} of ${texts.length} lines`);
    list.model = model; // the one that answered (flash-lite when flash was busy)
    return list;
  };
  // Busy (429: Gemini's free tier allows 10 a minute; 503: overloaded): Gemini flash-lite (its own, small daily quota)
  // at once, then the model again after 15 s (the minute's quota back), then once more. Then the next key / free one.
  const model = modelOf(c), lite = c.provider === 'gemini' && model === 'gemini-2.5-flash';
  for (let attempt = 1; ; attempt++) {
    try { return await ask(attempt % 2 || !lite ? model : FALLBACK_MODEL); } catch (e) {
      if (attempt >= 4 || [400, 401, 402, 403, 404, 456].includes(e.status)) throw e;
      await new Promise((r) => setTimeout(r, attempt === 2 ? 15000 : 300));
    }
  }
}
const ARABIC = /[\u0600-\u06FF]/; // without thinking, flash now and then slips an Arabic word into a Hebrew line

/** One key's translation: DeepL line for line, an LLM with the odd line that came back in mixed script asked once more. */
async function viaKey(texts, c, title) {
  if (!isLlm(c.provider)) return deepl(c, texts);
  const list = await llm(texts, c, title);
  const bad = list.flatMap((t, i) => (typeof t !== 'string' || ARABIC.test(t) ? [i] : []));
  if (bad.length) {
    const fixed = await llm(bad.map((i) => texts[i]), c, title).catch(() => google(bad.map((i) => texts[i])));
    bad.forEach((i, j) => { if (typeof fixed[j] === 'string' && (!ARABIC.test(fixed[j]) || typeof list[i] !== 'string')) list[i] = fixed[j]; });
  }
  return list;
}

// ---- which engine translated a file, for the subtitle menu and Settings: "עברית · Gemini 2.5 Flash"
const SHORT = { gemini: 'Gemini', anthropic: 'Claude', xai: 'Grok' };
const modelName = (p, m) => (p === 'gemini' ? m.replace(/-/g, ' ').replace(/\b[a-z]/g, (x) => x.toUpperCase())
  : isLlm(p) ? `${PROVIDERS[p]?.name || p} ${m}` : PROVIDERS[p]?.name || p);
/** by: { engines: [{provider, model}], free: some lines by the free translator }. */
export function byLabel(by) {
  if (!by) return 'עברית · תרגום אוטומטי'; // a file kept before 1.4.4
  const e = by.engines || [];
  if (!e.length) return 'עברית · תרגום חינמי (Google)';
  if (by.free) return `עברית · ${[...new Set(e.map((x) => SHORT[x.provider] || PROVIDERS[x.provider]?.name || x.provider))].join(' + ')} + חלק בתרגום חינמי`;
  return `עברית · ${e.map((x) => modelName(x.provider, x.model)).join(' + ')}`;
}
const used = (job, provider, model) => { if (!job.by.engines.some((x) => x.provider === provider && x.model === model)) job.by.engines.push({ provider, model }); };

// The last 10 titles translated on this device (Settings > Translations).
const HISTORY = path.join(DATA, 'translations.json');
export const history = () => { try { return JSON.parse(fs.readFileSync(HISTORY, 'utf8')); } catch { return []; } };
function remember(job, title, video) {
  const list = [{ title, video, label: byLabel(job.by), at: Date.now() }, ...history().filter((x) => !video || x.video !== video)].slice(0, 10);
  try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(HISTORY, JSON.stringify(list)); } catch {}
}

// Right-to-left lines need every line wrapped in an RTL embedding (U+202B ... U+202C), else trailing punctuation and
// mixed Hebrew/English lines come out scrambled in an LTR renderer (the addon's batchQueue.js applyRtlMarks).
const RLE = '‫', PDF = '‬';
export const rtl = (text) => String(text).split('\n').map((l) => {
  const clean = l.replace(/[‏‫‬]/g, '').replace(/\s+$/, '');
  return clean && RLE + clean + PDF;
}).join('\n');

// ---- jobs: one per source file, shared by every client and the warm-ups
const jobs = new Map(), byVideo = new Map();
const hashOf = (cues) => crypto.createHash('sha1').update(JSON.stringify(cues.map((c) => [c.start, c.end, c.text]))).digest('hex');
const fileOf = (hash) => path.join(DIR, `${hash}-he-auto.json`);

function keep(file, data) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
    const all = fs.readdirSync(DIR).filter((n) => n.endsWith('.json')).map((n) => path.join(DIR, n))
      .map((f) => [f, fs.statSync(f).mtimeMs]).sort((a, b) => b[1] - a[1]);
    for (const [f] of all.slice(KEEP)) fs.rmSync(f, { force: true });
  } catch {}
}

/** Picks the next chunk: the first line not yet asked for from where the viewer is (job.from), else from the start. */
function nextChunk(job) {
  const n = job.cues.length;
  let at = job.cues.findIndex((c) => c.end >= job.from);
  if (at < 0) at = 0;
  const free = (i) => job.out[i] == null && !job.busy[i]; // (a previewed line is busy until the key's comes)
  let i = at;
  while (i < n && !free(i)) i++;
  if (i >= n) { i = 0; while (i < n && !free(i)) i++; }
  if (i >= n) return null;
  const size = job.first ? FIRST : CHUNK;
  job.first = false;
  const idx = [];
  for (let k = i; k < n && idx.length < size && free(k); k++) idx.push(k);
  for (const k of idx) job.busy[k] = true;
  return idx;
}

// The keys to try, in order: { provider, key, model, baseUrl }[]; a key that fails a chunk is left for this job.
async function run(job, keys, title, video) {
  const live = [...keys];
  const worker = async () => {
    for (let idx; (idx = nextChunk(job));) {
      const texts = idx.map((k) => job.cues[k].text);
      // The first chunk shows at once in the free translator's words (~1 s); the key's replace them seconds later.
      if (live.length && idx.length === FIRST && !job.previewed) {
        job.previewed = true;
        google(texts).then((g) => idx.forEach((k, j) => { if (job.out[k] == null && typeof g[j] === 'string') job.out[k] = rtl(g[j].replace(NIQQUD, '')); }), () => {});
      }
      let got;
      while (!got && live.length) {
        const c = live[0];
        try { got = await viaKey(texts, c, title); used(job, c.provider, got.model || modelOf(c)); } catch (e) {
          console.warn('[translate]', c.provider, String(e.message).slice(0, 120), '- next key or the free translator for', idx.length, 'lines');
          if (live[0] === c) live.shift();
        }
      }
      if (!got) { job.degraded = job.by.free = true; got = await google(texts); }
      idx.forEach((k, j) => { job.out[k] = rtl(String(got[j] ?? job.cues[k].text).replace(NIQQUD, '')); job.busy[k] = false; });
    }
  };
  // Two at a time: the first chunk and the one after it start together; Gemini's free tier allows 10 requests a minute.
  await Promise.all([worker(), worker()]);
  job.done = true;
  job.ms = Date.now() - job.t0;
  console.log(`[translate] ${job.cues.length} lines in ${(job.ms / 1000).toFixed(1)} s (first chunk ${((job.firstMs || 0) / 1000).toFixed(1)} s)${job.degraded ? ', partly free translator' : ''} - ${byLabel(job.by)}`);
  if (!job.degraded) keep(fileOf(job.hash), { out: job.out, by: job.by });
  remember(job, title, video);
}

/**
 * The Hebrew translation of source cues, started (or found) for them: { cues, out[], done, promise }.
 * opts: keys (translation API keys to try in order, [] = free translator only), from (seconds, where the viewer is), title, video (the episode /
 * film id: a warm-up's job for it is used when this exact file has none yet).
 */
export function translation(cues, { keys = [], from = 0, title = '', video = '' } = {}) {
  const hash = hashOf(cues);
  let job = jobs.get(hash);
  if (!job && video && byVideo.has(video)) job = jobs.get(byVideo.get(video));
  if (!job) {
    job = { hash, cues, out: new Array(cues.length).fill(null), busy: [], from, first: true, done: false, t0: Date.now(), by: { engines: [], free: false } };
    try {
      let kept = JSON.parse(fs.readFileSync(fileOf(hash), 'utf8'));
      if (Array.isArray(kept)) kept = { out: kept, by: null }; // kept before 1.4.4: engine unknown
      if (kept.out?.length === cues.length) { job.out = kept.out; job.by = kept.by; job.done = true; fs.utimesSync(fileOf(hash), new Date(), new Date()); }
    } catch {}
    if (!job.done) {
      job.promise = run(job, keys, title, video).catch((e) => { job.error = e.message; job.done = true; console.warn('[translate]', e.message); jobs.delete(hash); });
      // First Hebrew lines: noted for the logs (time to first line).
      const watch = setInterval(() => { if (job.out.some((t) => t != null) || job.done) { job.firstMs ??= Date.now() - job.t0; clearInterval(watch); } }, 100);
    }
    jobs.set(hash, job);
    if (jobs.size > 30) jobs.delete(jobs.keys().next().value);
  }
  if (video) { byVideo.set(video, job.hash); if (byVideo.size > 100) byVideo.delete(byVideo.keys().next().value); }
  if (!job.done && from) job.from = from; // a seek: what is next from there goes first
  job.promise ??= Promise.resolve();
  return job;
}

/** What is translated so far, as cues (lines not yet done are left out). */
export const translatedCues = (job) => job.cues.flatMap((c, i) => (job.out[i] == null ? [] : [{ ...c, text: job.out[i] }]));

/** Cues [{start, end, text}] translated in full (times untouched). */
export async function translateCues(cues, opts) {
  const job = translation(cues, opts);
  await job.promise;
  if (job.error) throw new Error(job.error);
  return translatedCues(job);
}

// Subtitle addon answers (the list of files for a title) on disk: the last 50, for 24 h, so an engine restart never asks
// the free quotas (Wyzie: 1,000 a day) again.
// A failure (host down, HTTP error) is kept too, for 2 h, so a dead addon isn't asked again on every restart.
const LISTS = path.join(DATA, 'subtitle-lists.json'), LISTS_KEEP = 50, LISTS_TTL = 864e5, FAILED_TTL = 2 * 3600e3;
let lists;
const readLists = () => { try { return JSON.parse(fs.readFileSync(LISTS, 'utf8')); } catch { return {}; } };
function keepList(url, v) {
  lists[url] = { at: Date.now(), ...v };
  for (const k of Object.keys(lists).sort((x, y) => lists[y].at - lists[x].at).slice(LISTS_KEEP)) delete lists[k];
  try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(LISTS, JSON.stringify(lists)); } catch {}
}
export async function subtitleList(a, type, video) {
  const base = a.transportUrl.replace(/\/manifest\.json$/, '');
  const url = `${base}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(video).replace(/%3A/gi, ':')}.json`;
  lists ||= readLists();
  const hit = lists[url];
  if (hit?.failed && Date.now() - hit.at < FAILED_TTL) throw new Error('subtitle addon failed recently');
  if (hit && !hit.failed && Date.now() - hit.at < LISTS_TTL) return hit.subtitles;
  const local = isLocalUrl(url);
  if (!local && engineNoRealSubs()) throw new Error('Real subtitle addons are off (KOLNOA_NO_REAL_SUBS)');
  if (!local) console.info('subtitle request list', a.manifest?.name || 'unknown');
  let subtitles;
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`subtitles HTTP ${r.status}`);
    subtitles = (await r.json()).subtitles || [];
  } catch (e) { keepList(url, { failed: true }); throw e; }
  keepList(url, { subtitles });
  return subtitles;
}

/**
 * Pre-translation of a title (the next episode while one plays; never on card open: subtitle quotas): its first English addon file, when
 * no addon has Hebrew made by people. addons = the engine's installed addons (state.addons).
 */
export async function warm(addons, { type, video, title, key }) {
  if (!type || !video || byVideo.has(video)) return { ok: true, cached: byVideo.has(video) };
  const supports = (a) => {
    const m = a.manifest || {}, r = (m.resources || []).map((x) => (typeof x === 'string' ? { name: x } : x)).find((x) => x.name === 'subtitles');
    const prefixes = r?.idPrefixes || m.idPrefixes;
    return r && (r.types || m.types || []).includes(type) && (!prefixes || prefixes.some((p) => video.startsWith(p))) && !/translat/i.test(m.name || '');
  };
  const found = [], list = addons.filter(supports);
  await inRounds(list, async (a) => {
    try {
      const subtitles = await subtitleList(a, type, video);
      for (const s of subtitles) found.push({ ...s, o: list.indexOf(a) });
      return { subtitles };
    } catch { return null; }
  });
  const he = (l) => /^(he|heb|iw)$/i.test(l || ''), en = (l) => /^(en|eng)$/i.test(l || '');
  if (found.some((s) => he(s.lang))) return { ok: true, hebrew: true };
  const src = found.filter((s) => en(s.lang) && s.url).sort((a, b) => a.o - b.o)[0];
  if (!src) return { ok: false };
  return { ok: true, url: src.url, lang: src.lang };
}
