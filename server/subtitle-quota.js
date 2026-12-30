// Used by the desktop addon client and by the shared engine's subtitle file downloads.
export const nextUtcMidnight = (t = Date.now()) => (Math.floor(t / 864e5) + 1) * 864e5;
export const isLimitReply = (status, text) => status === 429 ||
  /rate.?limit|limit (reached|exceeded)|quota (exceeded|exhausted|reached)|too many requests/i.test(text || '');

// Kill switch for automated tests (KOLNOA_NO_REAL_SUBS=1 on the engine): subtitle addons and files on the internet are
// never asked, only local ones (the fake addon on the PC: localhost, 10.0.2.2 from the emulator, the LAN).
export const isLocalUrl = (u) => {
  try { return /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\]$)/.test(new URL(u).hostname); } catch { return false; }
};
export const engineNoRealSubs = () => typeof process !== 'undefined' && process.env?.KOLNOA_NO_REAL_SUBS === '1';

// Addons that spend Hen's Wyzie key (1,000 a day): SubSense, or any addon whose manifest or URL (also a base64 config
// segment) points at wyzie. They are asked only when no other subtitle addon has Hebrew made by people for the title.
const b64 = (s) => { try { return typeof atob === 'function' ? atob(s.replace(/-/g, '+').replace(/_/g, '/')) : ''; } catch { return ''; } };
export const isLastResort = (a) => {
  const m = a.manifest || {}, url = a.transportUrl || '';
  let path = url; try { path = decodeURIComponent(url); } catch {}
  return /subsense/i.test(`${m.id} ${m.name}`) || /wyzie/i.test(path + JSON.stringify(m)) ||
    path.split(/[/?=&]/).some((seg) => seg.length > 12 && /wyzie/i.test(b64(seg)));
};
export const isHebrew = (lang) => /^(he|heb|iw)$/i.test(lang || '');
/** Hebrew made by people in an addon answer (a translate addon's machine Hebrew doesn't count). */
export const hasHumanHebrew = (a, res) => !/translat/i.test(a.manifest?.name || '') && (res?.subtitles || []).some((s) => isHebrew(s.lang) && s.url);
/** Subtitle addons in two rounds: everyone else at once, then the last-resort ones only when nobody had Hebrew. */
export async function inRounds(addons, ask) {
  const late = addons.filter(isLastResort), first = addons.filter((a) => !isLastResort(a));
  const got = await Promise.all(first.map(ask));
  if (late.length && !got.some((res, i) => hasHumanHebrew(first[i], res))) await Promise.all(late.map(ask));
}
