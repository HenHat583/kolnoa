// Translation API keys: the provider is told by the key itself (detect), confirmed by one tiny real call (validate), and
// a chat request is sent the provider's way (chat). Keys never leave the engine and are never logged.
const OPENAI_COMPAT = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  xai: 'https://api.x.ai/v1',
};
export const PROVIDERS = {
  // best: the model of "Translation quality: Best" (Settings), the strongest of the provider for Hebrew subtitles.
  gemini: { name: 'Google Gemini', models: ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.5-pro'], best: 'gemini-pro-latest' }, // (2.5 Pro: 404 for new keys since late 2026; the alias follows the newest Pro)
  openai: { name: 'OpenAI', models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-5-mini', 'gpt-4.1'], best: 'gpt-4.1' },
  anthropic: { name: 'Anthropic Claude', models: ['claude-haiku-5-5', 'claude-haiku-4-5', 'claude-sonnet-5-5'], best: 'claude-sonnet-5-5' },
  openrouter: { name: 'OpenRouter', models: ['google/gemini-2.5-flash', 'openai/gpt-4o-mini', 'anthropic/claude-haiku-4.5', 'deepseek/deepseek-chat-v3.1', 'google/gemini-2.5-pro'], best: 'google/gemini-2.5-pro' },
  groq: { name: 'Groq', models: ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b'], best: 'openai/gpt-oss-120b' },
  xai: { name: 'xAI Grok', models: ['grok-3-mini', 'grok-4-fast-non-reasoning', 'grok-4'], best: 'grok-4' },
  deepl: { name: 'DeepL', models: [] },
  'deepl-pro': { name: 'DeepL Pro', models: [] },
  custom: { name: 'Custom (OpenAI-compatible)', models: [] },
};
export const isLlm = (provider) => !/^deepl/.test(provider);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The provider a key belongs to by its shape, or null (then probe() asks the known endpoints in turn). */
export function detect(raw) {
  const key = String(raw || '').trim();
  if (key.startsWith('sk-ant-')) return 'anthropic';
  if (key.startsWith('sk-or-')) return 'openrouter';
  if (key.startsWith('sk-')) return 'openai'; // sk-proj-, sk-svcacct-, the old sk-
  if (key.startsWith('AIza')) return 'gemini';
  if (key.startsWith('gsk_')) return 'groq';
  if (key.startsWith('xai-')) return 'xai';
  if (key.endsWith(':fx')) return 'deepl';
  if (UUID.test(key)) return 'deepl-pro';
  return null;
}
const deeplBase = (provider) => (provider === 'deepl' ? 'https://api-free.deepl.com/v2' : 'https://api.deepl.com/v2');
const compatBase = (c) => (c.provider === 'custom' ? String(c.baseUrl || '').replace(/\/+$/, '').replace(/\/chat\/completions$/, '') : OPENAI_COMPAT[c.provider]);
export const modelOf = (c) => c.model || PROVIDERS[c.provider]?.models[0] || '';

async function call(c, messages, maxTokens, json, signal, think) {
  if (c.provider === 'anthropic') {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: { 'x-api-key': c.key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: modelOf(c), max_tokens: maxTokens, temperature: 0.3, messages }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw httpError(r.status, d);
    return (d.content || []).map((x) => x.text || '').join('');
  }
  const body = { model: modelOf(c), messages, temperature: 0.3, max_tokens: maxTokens };
  if (json) body.response_format = { type: 'json_object' };
  // Gemini: no thinking unless asked for (think: "low", a few seconds more; Pro can't turn it off). Without it, a
  // subtitle chunk comes back in seconds instead of a minute, but with more wrong words.
  if (c.provider === 'gemini') body.reasoning_effort = think || /pro/.test(body.model) ? 'low' : 'none';
  // OpenAI's gpt-5 family takes max_completion_tokens and only the default temperature.
  if (/^gpt-5|^o\d/.test(body.model)) { delete body.max_tokens; delete body.temperature; body.max_completion_tokens = maxTokens; }
  const send = (b) => fetch(`${compatBase(c)}/chat/completions`, {
    method: 'POST', signal, headers: { Authorization: `Bearer ${c.key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(b),
  });
  let r = await send(body);
  // Some OpenAI-compatible servers refuse response_format: the prompt asks for JSON anyway.
  if (r.status === 400 && json && c.provider === 'custom') { delete body.response_format; r = await send(body); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw httpError(r.status, d);
  return d.choices?.[0]?.message?.content || '';
}
function httpError(status, d) {
  const msg = JSON.stringify(d?.error ?? d ?? '').slice(0, 3000); // (Gemini's quota ids come late in the answer)
  return Object.assign(new Error(`${status} ${msg}`), { status, msg });
}

/** One LLM chat turn, the answer's text. */
export const chat = (c, prompt, { json = true, maxTokens = 16000, signal = AbortSignal.timeout(180000), think = false } = {}) =>
  call(c, [{ role: 'user', content: prompt }], maxTokens, json, signal, think);

/** DeepL, line for line (50 a request), Hebrew, informal where DeepL supports it. */
export async function deepl(c, texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += 50) {
    const r = await fetch(`${deeplBase(c.provider)}/translate`, {
      method: 'POST', signal: AbortSignal.timeout(60000),
      headers: { Authorization: `DeepL-Auth-Key ${c.key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: texts.slice(i, i + 50), target_lang: 'HE', formality: 'prefer_less', preserve_formatting: true }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw httpError(r.status, d);
    out.push(...d.translations.map((t) => t.text));
  }
  return out;
}

/** What a failed call means for the key: 'invalid' | 'quota' | 'model' | 'network' | 'error'. */
export function statusOf(e) {
  const s = e.status, m = e.msg || '';
  if (!s) return 'network';
  if (s === 401 || s === 403 || /api.?key|API_KEY_INVALID|invalid.*(key|auth|token)|unauthori[sz]ed|authentication/i.test(m) && s === 400) return 'invalid';
  if (s === 402 || s === 429 || s === 456 || /quota|billing|credit|insufficient|balance|exceeded/i.test(m)) return 'quota';
  if (s === 404 || /model/i.test(m)) return 'model';
  return 'error';
}

/** One tiny real call: { status: 'valid' | 'invalid' | 'quota' | 'model' | 'network' | 'error', model, detail }. */
export async function validate(c) {
  const model = isLlm(c.provider) ? modelOf(c) : '';
  try {
    if (!isLlm(c.provider)) {
      const r = await fetch(`${deeplBase(c.provider)}/usage`, { headers: { Authorization: `DeepL-Auth-Key ${c.key}` }, signal: AbortSignal.timeout(15000) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw httpError(r.status, d);
      if (d.character_limit && d.character_count >= d.character_limit) return { status: 'quota', model, detail: 'character limit reached' };
      return { status: 'valid', model, detail: d.character_limit ? `${d.character_count}/${d.character_limit} characters` : '' };
    }
    if (c.provider === 'custom' && !compatBase(c)) return { status: 'error', model, detail: 'base URL missing' };
    await chat(c, 'Reply with the single word OK.', { json: false, maxTokens: 16, signal: AbortSignal.timeout(20000) });
    return { status: 'valid', model, detail: '' };
  } catch (e) {
    return { status: statusOf(e), model, detail: e.status ? `HTTP ${e.status}` : (e.cause?.code || e.name || 'network') };
  }
}

/** A key of no known shape: each known endpoint in turn, the first that doesn't refuse it as invalid. */
export async function probe(key) {
  let last = { provider: null, status: 'invalid', model: '', detail: 'no provider accepted this key' };
  for (const provider of ['gemini', 'openai', 'anthropic', 'openrouter', 'groq', 'xai', 'deepl', 'deepl-pro']) {
    const v = await validate({ provider, key });
    if (v.status !== 'invalid' && v.status !== 'network') return { provider, ...v };
    if (v.status === 'network') last = { provider: null, ...v };
  }
  return last;
}

export const mask = (key) => '••••' + String(key).slice(-4);
