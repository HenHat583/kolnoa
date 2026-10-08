import { useSyncExternalStore } from 'react';

const subscribe = (cb) => { addEventListener('hashchange', cb); return () => removeEventListener('hashchange', cb); };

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
