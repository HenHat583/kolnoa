// Used by the desktop addon client and by the shared engine's subtitle file downloads.
export const nextUtcMidnight = (t = Date.now()) => (Math.floor(t / 864e5) + 1) * 864e5;
export const isLimitReply = (status, text) => status === 429 ||
  /rate.?limit|limit (reached|exceeded)|quota (exceeded|exhausted|reached)|too many requests/i.test(text || '');
