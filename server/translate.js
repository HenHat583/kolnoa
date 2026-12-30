// Machine translation of subtitle cues into Hebrew, for titles that have no Hebrew subtitles made by people.
// The viewer's own translation API keys (Settings: any LLM provider, told by the key, server/providers.js; or DeepL), the
// first that works; Google's free web endpoint when there is no key or every key fails (the subtitle menu says so).
// Each request knows the work (Cinemeta meta, a series-wide name glossary with genders, the 10 lines before), and each
// chunk's Hebrew is checked by a second request that fixes lines only (1.4.5).
// A file is translated in big chunks from where the viewer is first (the first chunk is small, so Hebrew shows within
// seconds), the rest fills in behind. Progress is kept on disk chunk by chunk (the subtitle cache, last 100 files, under
// the engine's data folder, which app updates and restarts keep): a file left half-way resumes from the lines still
// missing, and lines a fallback engine did are asked of the key again; the key's lines are never asked twice (1.4.7).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA } from './paths.js';
import { isLocalUrl, engineNoRealSubs, inRounds } from './subtitle-quota.js';
import { chat, deepl, isLlm, modelOf, PROVIDERS } from './providers.js';
import { openTrack } from './mkvsubs.js';

const NIQQUD = /[֑-ׇ]/g; // vowel points machine translators sometimes add ("בַּיִת"); subtitles never have them
const FIRST = 20, CHUNK = 220; // lines: a fast first chunk, then 2 requests for the rest of a ~400-line episode
const DIR = path.join(DATA, 'subtitle-cache', 'he-auto'), KEEP = 100;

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

// ---- LLMs. Each request carries the work's context (title, synopsis, genre, era, the episode's name glossary with
// genders) and the 10 lines before the chunk; a second request per chunk checks the Hebrew and fixes lines only.
const GUIDELINES = `You are a top native-Israeli subtitle translator (Hebrew fansub and broadcast experience, anime and live action).
Write the way Israelis actually talk today, not translationese:
- Translate meaning, never word for word. Idioms, slang, jokes and insults become natural Hebrew that lands the same way.
- Profanity as strong as the source, not stronger or softer.
- Spoken register for dialogue: casual speech stays casual ("תסתכל/י", "מה קורה", "די כבר", "יאללה"), formal or period narration may be literary. Never stiff ("הבט", "הנך", "אנוכי") unless the character is formal.
- Short lines that can be read in a second or two: drop filler, keep at most 2 short lines, keep the \\n line breaks of each entry.
- Correct modern spelling without niqqud (כתיב מלא: "תקווה", "שמיים", "אנחנו"). Every word must be a real Hebrew word; re-read each line for typos.
- Gender: verbs, adjectives and "you" agree with the speaker and the addressee (use the glossary's genders; when unknown, infer from context).
- Names: always the glossary's Hebrew spelling, the same in every line. Nicknames that are words keep their nickname sense as the glossary says. Japanese honorifics only if the source has them.
- Keep the formatting tags (<i>, <b>, <u>) exactly around the matching words. Music notes and sound labels stay short.
- Acronyms take the Hebrew gershayim ״ (ביה״ס), never a bare " inside the JSON.
- Never merge, split, add or drop entries.`;

const strip = (t) => String(t).replace(/<[^>]+>/g, '').replace(/[‪-‮‏]/g, '');
// Hebrew acronyms (ביה"ס, צה"ל) put a bare quote inside a JSON string: read as gershayim (״) when the JSON breaks.
export const json = (text) => {
  const t = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try { return JSON.parse(t); } catch { return JSON.parse(t.replace(/([\u05D0-\u05EA])"(?=[\u05D0-\u05EA])/g, '$1״')); }
};
const warned = new Set(), refused = new Set();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Refused for good (this job): auth, no such model, a day's quota spent, a model the key has no quota for at all (Gemini
// Pro on the free tier: "limit: 0"). A minute's quota (429 PerMinute) or an overloaded model (503) is only busy.
export const isFatal = (e) => [400, 401, 402, 403, 404, 456].includes(e.status) || e.status === 429 && /PerDay|limit: 0\b|insufficient_quota|credit/i.test(e.msg || '');

/**
 * One request with backoff: busy (429 a minute's quota, 503 overloaded, network) is asked again after 4, 10, 20, 40 s
 * (or the wait Gemini names), never silently a weaker model. Quality Best: the key's own (Fast) model when Best stays busy.
 */
async function ask(c, prompt, think = false) {
  const models = [modelOf(c), ...(c.fast && c.fast !== modelOf(c) ? [c.fast] : [])];
  let last;
  for (const model of models) {
    if (refused.has(c.key + model) && model !== models.at(-1)) continue; // (refused for good once: not asked again while the engine runs)
    // (Best on its Fast model: that model thinks a little, the Best that is possible on this key)
    if (model !== models[0]) { think = true; if (!warned.has(c.key + model)) { warned.add(c.key + model); console.warn('[translate]', modelOf(c), 'refused:', String(last?.msg || last?.message).slice(0, 100), '- Best on', model); } }
    for (let attempt = 0; attempt < 5; attempt++) {
      try { const text = await chat({ ...c, model }, prompt, { think }); return { text, model }; } catch (e) {
        last = e;
        if (isFatal(e)) { if (model !== models.at(-1) && ![401, 403].includes(e.status)) { refused.add(c.key + model); break; } throw e; }
        if (attempt === 4) break;
        const named = +(String(e.msg || '').match(/retryDelay\W+(\d+)s/) || [])[1];
        await sleep(Math.min(60, named || [4, 10, 20, 40][attempt]) * 1000);
      }
    }
  }
  throw last;
}

/** The context block of a request: the work, its glossary and the lines just before. */
function contextOf(ctx, before = []) {
  const m = ctx.meta || {}, out = [];
  if (ctx.title || m.name) out.push(`Work: "${m.name || ctx.title}"${m.year ? ` (${m.year})` : ''}${m.genres?.length ? `, ${m.genres.join(', ')}` : ''}.`);
  if (m.description) out.push(`Synopsis: ${m.description}`);
  if (m.episode) out.push(`This episode: ${m.episode}`);
  if (ctx.gloss?.setting) out.push(`Setting and tone: ${ctx.gloss.setting}`);
  if (ctx.gloss?.names?.length) out.push(`Glossary (use exactly these Hebrew forms and genders):\n${ctx.gloss.names.map((n) => `- ${n.en} = ${n.he}${n.gender ? ` (${n.gender})` : ''}${n.note ? `: ${n.note}` : ''}`).join('\n')}`);
  if (before.length) out.push(`The lines just before this chunk (context only, don't translate):\n${before.map((x) => `${strip(x.en)}${x.he ? ` => ${strip(x.he)}` : ''}`).join('\n')}`);
  return out.join('\n\n');
}

async function llm(texts, c, ctx, before) {
  const prompt = `Translate each subtitle in the "texts" array into Hebrew.\n\n${contextOf(ctx, before)}\n\n${GUIDELINES}\n\nAnswer with a JSON object only: {"texts": [{"index": <index>, "text": "<Hebrew>"}]}, exactly ${texts.length} elements, indices 0 to ${texts.length - 1}.\n\nInput:\n${JSON.stringify({ texts: texts.map((text, index) => ({ index, text })) })}\n`;
  // A little thinking (Gemini Flash: "low"): measured on a real episode, far fewer wrong words for a few seconds more.
  let { text, model } = await ask(c, prompt, true);
  try { json(text); } catch { ({ text, model } = await ask(c, prompt, true)); } // a broken answer: asked once more
  // Answers without JSON mode (Claude, some custom servers) may wrap the object in prose or a code fence.
  const got = (json(text).texts || []).map((x) => (typeof x === 'string' ? { text: x } : x));
  // By index when the indices are the ones asked for (some answers count from 1), else in order when the count matches.
  const byIndex = new Map(got.map((x) => [Number(x.index), x.text]));
  let list = texts.map((_, i) => byIndex.get(i));
  if (list.some((t) => typeof t !== 'string') && got.length === texts.length) list = got.map((x) => x.text);
  // A line or two missing from a big chunk: those are asked again (viaKey), not the whole chunk.
  const missing = list.filter((t) => typeof t !== 'string').length;
  if (missing > Math.max(2, texts.length / 10)) throw new Error(`${c.provider} answered ${got.length} of ${texts.length} lines`);
  list.model = model;
  return list;
}

/**
 * The QA pass: the Hebrew back with the English; every line comes back, corrected where needed (asked line by line: a
 * "list only the fixes" answer misses most of them in a big chunk). [{i, text}] for the lines that changed.
 */
export async function review(texts, he, c, ctx) {
  const prompt = `You are a strict Israeli subtitle editor proofreading a Hebrew translation line by line.\n\n${contextOf(ctx)}\n\nFor EVERY line, compare the Hebrew with the English and output the final Hebrew. Fix: spelling mistakes and non-words, words that don't fit (a wrong verb, a false friend), grammar and prepositions (את/איתך/אותך, ל/ב), gender agreement of verbs, adjectives and "you" (glossary genders), names not spelled as in the glossary, stiff or literal phrasing an Israeli wouldn't say, lines too long to read. If a line is already good, output it unchanged. Keep the meaning, the formatting tags and the \\n breaks.\n\nAnswer with a JSON object only: {"texts": [{"index": <index>, "text": "<final Hebrew>"}]}, exactly ${texts.length} elements.\n\nInput:\n${JSON.stringify({ lines: texts.map((en, index) => ({ index, en, he: he[index] })) })}\n`;
  const { text } = await ask(c, prompt, true);
  const norm = (t) => strip(t).replace(/\s+/g, ' ').trim();
  return (json(text).texts || []).filter((f) => Number.isInteger(+f.index) && typeof he[+f.index] === 'string' && typeof f.text === 'string' && f.text.trim()
    && !ARABIC.test(f.text) && norm(f.text) !== norm(he[+f.index]) && f.text.length < 3 * Math.max(20, he[+f.index].length)).map((f) => ({ i: +f.index, text: f.text }));
}

/** The episode's glossary: characters (Hebrew spelling, gender), recurring terms, setting and tone; the series' kept one first. */
async function glossary(cues, c, ctx) {
  const kept = ctx.gloss?.names || [];
  const dialogue = cues.map((x) => strip(x.text).replace(/\n/g, ' ')).join('\n').slice(0, 30000);
  const prompt = `Prepare a Hebrew subtitle glossary for this episode.\n\n${contextOf({ ...ctx, gloss: null })}\n${ctx.meta?.cast?.length ? `\nCast (actors): ${ctx.meta.cast.join(', ')}\n` : ''}${kept.length ? `\nAlready decided for this series (keep these exactly, add new ones):\n${kept.map((n) => `- ${n.en} = ${n.he} (${n.gender || '?'})`).join('\n')}\n` : ''}
List every character name, nickname and recurring proper noun or term in the dialogue: its standard Hebrew spelling (transliterate names the way Israeli fans and dubs write them; nicknames that are words, like "Cabbage", get their Hebrew meaning when the show uses them as nicknames), and each character's gender. Also one line on setting, era and how the characters talk (register).

Answer with a JSON object only: {"setting": "...", "names": [{"en": "...", "he": "...", "gender": "male|female|group|unknown", "note": "<few words, optional>"}]}

Dialogue:\n${dialogue}\n`;
  const { text } = await ask(c, prompt, true);
  const g = json(text), names = [...kept];
  // (a Hebrew form in another script now and then: left out, the translation decides then)
  for (const n of g.names || []) if (n?.en && /^[\u05D0-\u05EA'"״׳\s.-]+$/.test(n?.he || '') && !names.some((k) => k.en.toLowerCase() === String(n.en).toLowerCase())) names.push({ en: String(n.en), he: String(n.he), gender: n.gender, note: n.note });
  return { setting: ctx.gloss?.setting || g.setting || '', names: names.slice(0, 80) };
}

// The work's meta (Cinemeta, by the IMDb id of the episode / film; no subtitle quota), kept while the engine runs.
const metas = new Map();
async function metaOf(video, title) {
  const m = String(video || '').match(/^(tt\d+)(?::(\d+):(\d+))?/);
  if (!m) return { name: title };
  if (!metas.has(m[1])) {
    metas.set(m[1], (async () => {
      for (const type of m[2] ? ['series', 'movie'] : ['movie', 'series']) {
        const r = await fetch(`https://v3-cinemeta.strem.io/meta/${type}/${m[1]}.json`, { signal: AbortSignal.timeout(8000) }).catch(() => null);
        const d = (await r?.json().catch(() => null))?.meta;
        if (d?.name) return d;
      }
      return null;
    })());
  }
  const d = await metas.get(m[1]) || {};
  const ep = m[2] && (d.videos || []).find((v) => v.season === +m[2] && (v.episode ?? v.number) === +m[3]);
  return { name: d.name || title, year: d.year || d.releaseInfo, genres: d.genres || d.genre, description: d.description, cast: d.cast, series: m[1],
    episode: ep ? `S${m[2]}E${m[3]} "${ep.name || ep.title || ''}": ${ep.overview || ep.description || ''}`.slice(0, 1200) : '' };
}

// The series' glossary on disk (subtitle-cache/glossary, the last 30 series): one Hebrew spelling for a name in every episode.
const GLOSS = path.join(DATA, 'subtitle-cache', 'glossary');
const glossFile = (id) => path.join(GLOSS, `${id.replace(/\W/g, '_')}.json`);
const readGloss = (id) => { try { return JSON.parse(fs.readFileSync(glossFile(id), 'utf8')); } catch { return null; } };
function keepGloss(id, g) {
  try {
    fs.mkdirSync(GLOSS, { recursive: true });
    fs.writeFileSync(glossFile(id), JSON.stringify(g));
    const all = fs.readdirSync(GLOSS).map((n) => path.join(GLOSS, n)).map((f) => [f, fs.statSync(f).mtimeMs]).sort((a, b) => b[1] - a[1]);
    for (const [f] of all.slice(30)) fs.rmSync(f, { force: true });
  } catch {}
}

/** The context of a job: meta, then the glossary (kept for the series, extended by this episode). Never fails. */
async function prepare(job, c, title, video) {
  const ctx = { title, meta: await metaOf(video, title).catch(() => ({ name: title })) };
  const id = ctx.meta.series || (title && `t-${title}`);
  ctx.gloss = id ? readGloss(id) : null;
  if (c && isLlm(c.provider) && !(ctx.gloss?.videos || []).includes(video || job.hash)) {
    try {
      const g = await glossary(job.cues.filter((x) => x.text != null && !x.skip), c, ctx);
      ctx.gloss = { ...g, videos: [...(ctx.gloss?.videos || []), video || job.hash].slice(-50) };
      if (id) keepGloss(id, ctx.gloss);
    } catch (e) { console.warn('[translate] glossary', String(e.message).slice(0, 120)); }
  }
  return ctx;
}

const ARABIC = /[؀-ۿ]/; // without thinking, flash now and then slips an Arabic word into a Hebrew line

/** One key's translation: DeepL line for line; an LLM with the odd line that came back in mixed script asked once more. */
async function viaKey(texts, c, ctx, before) {
  if (!isLlm(c.provider)) return deepl(c, texts);
  const list = await llm(texts, c, ctx, before);
  const bad = list.flatMap((t, i) => (typeof t !== 'string' || ARABIC.test(t) ? [i] : []));
  if (bad.length) {
    const fixed = await llm(bad.map((i) => texts[i]), c, ctx).catch(() => google(bad.map((i) => texts[i])));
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
// v2 (1.4.5): files of the old pipeline (no context, no check) are translated again when opened; Fast and Best apart.
const VERSION = 'v2';
const hashOf = (cues, tier) => crypto.createHash('sha1').update(VERSION + tier + JSON.stringify(cues.map((c) => [c.start, c.end, c.text]))).digest('hex');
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

/** A job's progress on disk: every line done so far, and whether the key did it ('key') or a fallback engine. */
export function save(job) {
  keep(fileOf(job.hash), { out: job.out, src: job.out.map((t, k) => (job.src[k] === 'skip' ? 'skip' : t == null ? null : job.src[k] === 'key' || job.src[k] === 'song' ? 'key' : 'free')), by: job.by,
    // (the video's own track, 1.4.8: line ends are only known once a line is read, kept so a finished file needs no reading)
    ...(job.lines && { ends: job.cues.map((c) => c.end) }) });
}
/**
 * A kept file into a job: the key's lines stay; with a key, a fallback engine's lines are shown and asked again (as
 * 'preview', in order from where the viewer is); without one they stay as they are. Done when nothing is left to ask.
 * (A file kept before 1.4.7 has no src: it was only kept when finished by the key.)
 */
export function resume(job, kept, hasKey) {
  job.out = kept.out; job.by = kept.by || job.by;
  job.src = kept.src ? kept.src.map((s, k) => (s === 'skip' ? 'skip' : kept.out[k] == null ? undefined : s === 'key' ? 'key' : hasKey ? 'preview' : 'free')) : kept.out.map(() => 'key');
  if (job.lines && kept.ends?.length === job.cues.length) kept.ends.forEach((e, k) => { if (e) job.cues[k].end = e; });
  if (job.lines) job.src.forEach((s, k) => { if (s === 'skip') job.cues[k].skip = true; });
  job.done = job.out.every((t, k) => job.src[k] === 'skip' || t != null && (job.src[k] === 'key' || !hasKey));
  if (!job.done) console.log(`[translate] resuming: ${job.src.filter((s) => s === 'key').length} of ${job.out.length} lines kept on disk`);
}

/** Picks the next chunk: the first line not yet asked for from where the viewer is (job.from), else from the start. */
function nextChunk(job) {
  const n = job.cues.length;
  let at = job.cues.findIndex((c) => c.end >= job.from);
  if (at < 0) at = 0;
  // (a previewed line still needs the key's; a line of the video's track not read yet, or with nothing to say, is not asked)
  const free = (i) => job.cues[i].text != null && !job.cues[i].skip && !job.cues[i].song && (!job.src[i] || job.src[i] === 'preview') && !job.busy[i];
  let i = at;
  while (i < n && !free(i)) i++;
  if (i >= n) { i = 0; while (i < n && !free(i)) i++; }
  if (i >= n) return null;
  const size = job.first ? FIRST : CHUNK;
  const idx = [];
  let k = i;
  for (; k < n && idx.length < size; k++) { if (job.cues[k].skip || job.cues[k].song) continue; if (!free(k)) break; idx.push(k); }
  // The video's track still being read right after these lines: wait for a full chunk (fewer, better requests), unless
  // it is the first one or the reading waits for the playhead (a torrent).
  if (!job.first && job.pending && !job.idle && idx.length < size && k < n && job.cues[k].text == null) return null;
  job.first = false;
  for (const x of idx) job.busy[x] = true;
  return idx;
}

const clean = (t) => rtl(String(t).replace(NIQQUD, ''));

// The keys to try, in order: { provider, key, model, baseUrl }[]. A key that is refused (invalid, out of its daily quota)
// is left for this job; a key that is only busy is asked again with backoff, and a chunk it still can't do is shown in the
// free translator's words, asked of the key once more at the end, and named in the subtitle menu if that fails too.
/**
 * Lines shown at once in the free translator's words (~1 s) until the key's replace them (1.4.6): the viewer's position
 * when a job starts or is joined / seeked, and every chunk as the key starts on it. A key that is slow, busy (backoff,
 * minutes on a free tier) or still preparing the glossary never leaves the screen without Hebrew.
 */
export function preview(job, idx) {
  idx = idx.filter((k) => job.out[k] == null && job.cues[k].text != null && !job.cues[k].skip);
  if (!idx.length) return Promise.resolve();
  return google(idx.map((k) => job.cues[k].text)).then((g) => idx.forEach((k, j) => { if (job.out[k] == null && typeof g[j] === 'string') { job.out[k] = clean(g[j]); job.src[k] = 'preview'; } }), () => {});
}
const around = (job, from) => {
  const at = Math.max(0, job.cues.findIndex((c) => c.end >= from)), idx = [];
  for (let k = at; k < job.cues.length && idx.length < FIRST; k++) idx.push(k);
  return idx;
};

// ---- the video's own English track (1.4.8, server/mkvsubs.js): every line's time is known from the file's index, its
// text is read in small windows from where the viewer is (a seek moves the reading), each window shown at once in the
// free translator's words; the key translates in chunks behind. A torrent is only read up to 10 minutes ahead of the
// playhead (its pieces are fetched for the player anyway), a debrid / HTTP file all the way through (~1 KB a line).
const WIN = 12, AHEAD = 600;
const more = (job, ms = 5000) => new Promise((r) => { (job.waiters ??= []).push(r); setTimeout(r, ms); });
const wake = (job) => { for (const r of (job.waiters || []).splice(0)) r(); };
async function readLoop(job, hasKey) {
  const n = job.cues.length, need = (k) => job.cues[k].text == null && !job.cues[k].skip && job.src[k] !== 'key';
  let fails = 0, read = 0;
  const songWork = [];
  for (;;) {
    const at = Math.max(0, job.cues.findIndex((c) => c.start >= job.from - 2)), idx = [];
    for (let k = at; k < n && idx.length < (read ? 3 * WIN : WIN); k++) if (need(k) && job.cues[k].start <= job.from + job.ahead) idx.push(k);
    if (!idx.length && job.ahead === Infinity) for (let k = 0; k < at && idx.length < 3 * WIN; k++) if (need(k)) idx.push(k);
    if (!idx.length) {
      if (!job.cues.some((c, k) => need(k))) break;
      if (!job.idle) { job.idle = true; wake(job); }
      await sleep(3000); continue; // (a torrent: the playhead moves on, or a seek)
    }
    job.idle = false;
    try {
      const got = await job.lines(idx);
      fails = 0; read += idx.length;
      idx.forEach((k, j) => {
        const c = got[j];
        // (nothing to say: a drawing, song romaji; karaoke and typesetting repeat a line at the same moment: once is enough)
        const dup = c?.text && job.cues.slice(Math.max(0, k - 4), k).some((p) => p.text === c.text && Math.abs(p.start - c.start) < 0.15);
        if (!c?.text || dup) { job.cues[k].skip = true; job.src[k] = 'skip'; if (c?.lyric) job.cues[k].lyric = true; } else Object.assign(job.cues[k], { text: c.text, end: c.end, song: !!c.song });
      });
      // Song lyrics (an English line with a romaji twin at the same moment, or a song style): Gemini cuts its answer short
      // on lyrics (recitation), so the free translator does those lines for good.
      for (const k of idx) if (job.cues[k].lyric) for (let j = Math.max(0, k - 3); j <= Math.min(n - 1, k + 3); j++) if (job.cues[j].text != null && Math.abs(job.cues[j].start - job.cues[k].start) < 0.6) job.cues[j].song = true;
      const songs = job.cues.flatMap((c, k) => (c.song && job.src[k] !== 'song' && job.src[k] !== 'key' && !job.busy[k] ? [k] : []));
      for (const k of songs) job.src[k] = 'song';
      if (songs.length) songWork.push(google(songs.map((k) => job.cues[k].text)).then((g) => songs.forEach((k, j) => { if (typeof g[j] === 'string' && job.src[k] !== 'key') { job.out[k] = clean(g[j]); job.src[k] = 'song'; } }), () => {}));
      if (hasKey) preview(job, idx.filter((k) => !job.cues[k].song)).then(() => wake(job));
    } catch (e) {
      console.warn('[translate] video subtitles', String(e.message).slice(0, 120));
      if (++fails >= 5) { if (!read) throw new Error("The video's subtitles could not be read"); break; }
      await sleep(3000 * fails);
    }
    wake(job);
  }
  await Promise.all(songWork);
  job.pending = false; job.idle = false; wake(job);
}

async function run(job, keys, title, video) {
  const live = [...keys];
  let reading;
  if (job.lines) {
    reading = readLoop(job, live.length > 0);
    reading.catch(() => {});
    // The glossary needs the dialogue: what is read in the first ~40 s (all of a debrid file, the next minutes of a torrent).
    // (nothing readable at all: the job fails, the client falls back to an addon file)
    const t = Date.now(), llm = live.some((c) => isLlm(c.provider));
    while (job.pending && !job.idle && (llm ? Date.now() - t < 40000 : !job.cues.some((c) => c.text != null))) await Promise.race([more(job), reading]);
  } else if (live.length) preview(job, around(job, job.from));
  const ctx = await prepare(job, live.find((c) => isLlm(c.provider)), title, video);
  job.glossary = ctx.gloss?.names?.length || 0;
  // Running context: the 10 lines before a chunk, with the key's Hebrew where it is done.
  const before = (i0) => job.cues.slice(Math.max(0, i0 - 10), i0).map((c, j) => { const k = Math.max(0, i0 - 10) + j; return { en: c.text, he: job.src[k] === 'key' ? job.out[k] : null }; }).filter((x) => x.en != null);
  const chunk = async (idx) => {
    const texts = idx.map((k) => job.cues[k].text);
    preview(job, idx);
    let got, c;
    while (!got && live.length) {
      c = live[0];
      try { got = await viaKey(texts, c, ctx, before(idx[0])); used(job, c.provider, got.model || modelOf(c)); } catch (e) {
        console.warn('[translate]', c.provider, String(e.message).slice(0, 160), isFatal(e) ? '- next key' : '- busy: the free translator for now for', idx.length, 'lines');
        if (!isFatal(e)) break;
        if (live[0] === c) live.shift();
      }
    }
    if (!got) {
      // (the free translator down too: what is shown stays, the lines are left for the second chance, never the whole job)
      got = await google(texts).catch((e) => { console.warn('[translate] free translator', String(e.message).slice(0, 120)); return []; });
      idx.forEach((k, j) => { if (job.src[k] !== 'key') { if (typeof got[j] === 'string') { job.out[k] = clean(got[j]); job.src[k] = 'free'; } else job.src[k] = 'failed'; } job.busy[k] = false; });
      save(job);
      return false;
    }
    console.log(`[translate] chunk ${idx[0]}-${idx[idx.length - 1]} (${idx.length} lines) by ${c.provider}`);
    idx.forEach((k, j) => { job.out[k] = clean(got[j] ?? job.cues[k].text); job.src[k] = 'key'; job.busy[k] = false; });
    save(job); // (before the check: an app closed meanwhile keeps the key's lines)
    // The QA pass: one request more per chunk, line-level corrections only.
    if (isLlm(c.provider)) {
      try {
        const fixes = await review(texts, got, c, ctx);
        for (const f of fixes) job.out[idx[f.i]] = clean(f.text);
        job.fixed += fixes.length;
      } catch (e) { console.warn('[translate] review', String(e.message).slice(0, 120)); }
    }
    save(job);
    return true;
  };
  const worker = async () => { for (;;) { const idx = nextChunk(job); if (idx) await chunk(idx); else if (job.pending) await more(job); else break; } };
  // Two at a time: the first chunk and the one after it start together (Gemini's free tier allows 10 requests a minute).
  await Promise.all([worker(), worker()]);
  // A second chance for the lines the free translator did while the key was busy.
  const weak = () => job.out.flatMap((_, k) => (job.src[k] === 'key' || job.src[k] === 'song' || job.cues[k].skip || job.cues[k].song || job.cues[k].text == null ? [] : [k]));
  for (let i = 0, w = weak(); live.length && i < w.length; i += CHUNK) await chunk(w.slice(i, i + CHUNK));
  job.degraded = job.by.free = weak().length > 0;
  job.done = true;
  job.ms = Date.now() - job.t0;
  console.log(`[translate] ${job.cues.length} lines in ${(job.ms / 1000).toFixed(1)} s (first chunk ${((job.firstMs || 0) / 1000).toFixed(1)} s), glossary ${job.glossary}, ${job.fixed} lines fixed by the check${job.degraded ? `, ${weak().length} lines free translator` : ''} - ${byLabel(job.by)}`);
  save(job);
  // Partly by the free translator while a key was busy: the next opening (after 2 min) asks the key again.
  if (job.degraded && keys.length) setTimeout(() => { if (jobs.get(job.hash) === job) jobs.delete(job.hash); }, 120000).unref?.();
  remember(job, title, video);
}

/**
 * The Hebrew translation of source cues, started (or found) for them: { cues, out[], done, promise }.
 * opts: keys (translation API keys to try in order, [] = free translator only), from (seconds, where the viewer is), title, video (the episode /
 * film id: a warm-up's job for it is used when this exact file has none yet).
 */
export function translation(cues, { keys = [], from = 0, title = '', video = '', key, lines, torrent } = {}) {
  const tier = keys[0]?.best ? 'best' : 'fast';
  const hash = key ? crypto.createHash('sha1').update(VERSION + tier + key).digest('hex') : hashOf(cues, tier);
  let job = jobs.get(hash);
  // (the video's own track is never swapped for a warm-up's addon file)
  if (!job && video && !lines && byVideo.has(video)) job = jobs.get(byVideo.get(video));
  if (!job) {
    job = { hash, cues, out: new Array(cues.length).fill(null), src: [], busy: [], fixed: 0, from, first: true, done: false, t0: Date.now(), by: { engines: [], free: false },
      // lines: reads the video track's lines idx[] → [{start, end, text} | null] (cues have text null until read)
      ...(lines && { lines, pending: true, idle: false, ahead: torrent ? AHEAD : Infinity, fromVideo: true }) };
    try {
      const kept = JSON.parse(fs.readFileSync(fileOf(hash), 'utf8'));
      if (kept.out?.length === cues.length) { resume(job, kept, keys.length > 0); fs.utimesSync(fileOf(hash), new Date(), new Date()); }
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
  // A seek, or a job joined later (a card's warm-up started at 0:00): what is next from there goes first, and its lines
  // show at once in the free translator's words.
  if (!job.done && from && Math.abs(from - job.from) > 5) { job.from = from; wake(job); if (keys.length) preview(job, around(job, from)); }
  job.promise ??= Promise.resolve();
  return job;
}

/** What is translated so far, as cues (lines not yet done are left out). */
export const translatedCues = (job) => job.cues.flatMap((c, i) => (job.out[i] == null ? [] : [{ start: c.start, end: c.end, text: job.out[i] }]));

/** The menu's name of a job's translation: the engine, and (1.4.8) that it was made from the video's own English. */
export function jobLabel(job) {
  const by = job.done || job.by?.engines?.length ? byLabel(job.by) : 'עברית · תרגום אוטומטי';
  if (!job.fromVideo) return by;
  const engine = by.replace(/^עברית · /, '');
  return `עברית (תרגום אוטומטי · from the video's English)${engine === 'תרגום אוטומטי' ? '' : ` · ${engine}`}`;
}

// The video's English text track, opened once per file (its index), for videoTranslation.
const opened = new Map();
/**
 * The Hebrew translation of the video's own English text track (url: the stream, as the engine can read it; number: a
 * track, else the best English one), or null when it has none that can be read that way (not Matroska / MP4, no index
 * entries for its lines, only picture subtitles): the client then translates an addon's English file.
 */
export async function videoTranslation(url, headers, number, opts) {
  const k = `${url}#${number || ''}`;
  if (!opened.has(k)) {
    opened.set(k, openTrack(url, headers, number).catch((e) => { console.warn('[translate] video track', String(e.message).slice(0, 120)); opened.delete(k); return null; }));
    if (opened.size > 20) opened.delete(opened.keys().next().value);
  }
  const t = await opened.get(k);
  if (!t?.track || !t.times.length) return null;
  t.cues ??= t.times.map((s, i) => ({ start: s, end: s + (t.durs?.[i] || 3), text: null }));
  // (the times of every line name the release: the same file from another debrid link or a torrent shares the translation)
  return translation(t.cues, { ...opts, key: `video|${t.track.codec}|${t.times.map((x) => x.toFixed(2)).join(',')}`, lines: t.lines, torrent: /\/torrent\/[0-9a-f]{40}/i.test(url) });
}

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
export async function warm(addons, { type, video, title, key, stream }) {
  if (!type || !video || (!stream && byVideo.has(video))) return { ok: true, cached: byVideo.has(video) };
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
