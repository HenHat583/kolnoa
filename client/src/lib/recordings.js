// Recordings: shared polling hook + actions. The engine records; the UI only schedules, stops and plays.
import { useEffect, useState } from 'react';
import { req } from './store.js';
import { ENGINE } from './engine.js';

let cache = [];
const listeners = new Set();
const refresh = async () => {
  try { cache = await req('GET', '/api/recordings'); listeners.forEach((l) => l(cache)); } catch {}
  return cache;
};

export function useRecordings(pollMs = 5000) {
  const [list, setList] = useState(cache);
  useEffect(() => {
    listeners.add(setList);
    refresh();
    const iv = setInterval(() => document.visibilityState === 'visible' && refresh(), pollMs);
    return () => { listeners.delete(setList); clearInterval(iv); };
  }, []);
  return list;
}

const ONE_HOUR = 3600e3;
// Records a programme (or, without guide data, the next hour) on a channel.
export async function record(ch, prog) {
  const now = Date.now();
  const r = await req('POST', '/api/recordings', {
    ch: ch.id, title: prog?.t || ch.name, start: prog ? prog.s : now, end: prog ? prog.e : now + ONE_HOUR,
  });
  await refresh();
  return r;
}
export const stopRecording = async (id) => { await req('POST', `/api/recordings/${id}/stop`); return refresh(); };
export const deleteRecording = async (id) => { await req('DELETE', `/api/recordings/${id}`); return refresh(); };
export const recordingUrl = (r) => `${ENGINE}/recordings/${r.id}`;

// Is this programme (or the channel right now) already being recorded / scheduled?
export const recFor = (list, chId, prog) => list.find((r) => r.ch === chId && ['scheduled', 'recording'].includes(r.status)
  && (prog ? r.start < prog.e && prog.s < r.end : r.start <= Date.now() && Date.now() < r.end));
