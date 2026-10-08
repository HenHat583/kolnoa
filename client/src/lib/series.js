// Episodes of every series in the library — feeds the calendar and new-episode notifications.
import { useEffect, useState } from 'react';
import { useStore } from './store.js';
import { getMeta } from './addons.js';
import { releasedOf } from './util.js';

let shared = { key: null, p: null };

async function load(items, addons) {
  const out = [];
  const queue = [...items];
  const worker = async () => {
    for (let item; (item = queue.shift());) {
      try {
        const meta = await getMeta(addons, 'series', item._id, { cacheHours: 6 });
        for (const video of meta.videos || []) if (releasedOf(video)) out.push({ item, meta, video, date: new Date(releasedOf(video)) });
      } catch {}
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  return out.sort((a, b) => a.date - b.date);
}

export function useSeriesVideos() {
  const library = useStore((s) => s.library);
  const addons = useStore((s) => s.addons);
  const items = Object.values(library).filter((i) => !i.removed && i.type === 'series');
  const key = items.map((i) => i._id).sort().join(',') + '|' + addons.map((a) => a.transportUrl).join(',');
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!addons.length) return;
    if (shared.key !== key) shared = { key, p: load(items, addons) };
    let live = true;
    shared.p.then((d) => live && setData(d));
    return () => { live = false; };
  }, [key]);
  return data;
}

const SEEN = 'kolnoa:notifSeen';
const WINDOW_DAYS = 14;

export function useNotifications() {
  const videos = useSeriesVideos() || [];
  const library = useStore((s) => s.library);
  const [seen, setSeen] = useState(() => +localStorage.getItem(SEEN) || 0);
  const now = Date.now();
  const items = videos
    .filter(({ item, video, date }) => date <= now && now - date < WINDOW_DAYS * 864e5 && !(library[item._id]?.state.watched || []).includes(video.id))
    .reverse();
  return {
    items,
    unread: items.filter(({ date }) => date > seen).length,
    markRead: () => { localStorage.setItem(SEEN, String(now)); setSeen(now); },
  };
}
