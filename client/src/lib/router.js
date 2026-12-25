import { createContext, useContext, useSyncExternalStore } from 'react';

const subscribe = (cb) => { addEventListener('hashchange', cb); return () => removeEventListener('hashchange', cb); };

// The preview card plays the title in a real player before the address bar points at it: that player reads its query
// (and whether it is still the small, muted preview) from here.
export const PlayerRoute = createContext(null);
export const usePlayerRoute = () => useContext(PlayerRoute);

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => location.hash);
  const [path, qs = ''] = hash.replace(/^#\/?/, '').split('?');
  return { parts: path.split('/').filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(qs), hash };
}

export const href = (parts, query) => {
  const q = query && new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '')).toString();
  return '#/' + parts.filter((p) => p != null).map(encodeURIComponent).join('/') + (q ? '?' + q : '');
};

export const go = (parts, query) => { location.hash = href(parts, query); };
