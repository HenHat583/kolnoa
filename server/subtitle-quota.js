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
