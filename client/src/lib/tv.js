// Live TV channel organisation: the profile's custom group/channel order, hidden items, favourites, numbers.

// Kids profiles never see adult groups.
export const ADULT = /\b(adult|xxx|porn|18\s*\+|for adults)\b|למבוגרים/i;

export const ALL = '__all', FAV = '__fav', RECENT = '__recent';

// Stable sort: items named in `order` first (in that order), the rest keep their original order.
export function applyOrder(items, order = [], key = (x) => x) {
  const pos = new Map(order.map((k, i) => [k, i]));
  return items.map((x, i) => [x, pos.has(key(x)) ? pos.get(key(x)) : order.length + i]).sort((a, b) => a[1] - b[1]).map(([x]) => x);
}

export function organize(channels, tv = {}, { kids = false, edit = false } = {}) {
  const byGroup = new Map();
  for (const c of channels) {
    if (!byGroup.has(c.group)) byGroup.set(c.group, []);
    byGroup.get(c.group).push(c);
  }
  const hiddenGroups = new Set(tv.hiddenGroups), hidden = new Set(tv.hidden);
  let groups = applyOrder([...byGroup.keys()], tv.groupOrder);
  if (kids) groups = groups.filter((g) => !ADULT.test(g));
  if (!edit) groups = groups.filter((g) => !hiddenGroups.has(g));

  const lists = {};
  for (const g of groups) lists[g] = applyOrder(byGroup.get(g), tv.channelOrder?.[g], (c) => c.id).filter((c) => edit || !hidden.has(c.id));
  // "All" keeps the playlist's own order (BobTV's: the main channels first) until the viewer orders groups or channels
  const shown = new Set(groups), ordered = tv.groupOrder?.length || Object.keys(tv.channelOrder || {}).length;
  const all = (ordered ? groups.flatMap((g) => lists[g]) : channels.filter((c) => shown.has(c.group))).filter((c) => !hiddenGroups.has(c.group) && !hidden.has(c.id));

  // Numbers: custom → provider → position in "All". A custom number wins: whatever else had it moves to the next free one,
  // so every number reaches exactly one channel.
  const numbers = new Map(), taken = new Set();
  const give = (c, n) => { numbers.set(c.id, n); taken.add(n); };
  for (const c of all) { const n = +tv.numbers?.[c.id]; if (n > 0 && !taken.has(n)) give(c, n); }
  for (const c of all) if (!numbers.has(c.id) && c.num > 0 && !taken.has(c.num)) give(c, c.num);
  all.forEach((c, i) => { if (numbers.has(c.id)) return; let n = i + 1; while (taken.has(n)) n++; give(c, n); });
  const visible = new Map(all.map((c) => [c.id, c]));
  const pick = (ids = []) => ids.map((id) => visible.get(id)).filter(Boolean);

  lists[ALL] = all;
  lists[FAV] = pick(tv.favorites);
  lists[RECENT] = pick(tv.recent);
  return { groups, lists, numberOf: (id) => numbers.get(id), byNumber: (n) => all.find((c) => numbers.get(c.id) === n) };
}

// A channel's own number (empty = automatic); another channel holding that number gives it up.
export const withNumber = (numbers = {}, id, n) => {
  const out = Object.fromEntries(Object.entries(numbers).filter(([k, v]) => k !== id && +v !== +n));
  if (+n > 0) out[id] = +n;
  return out;
};

export const move = (list, from, to) => {
  const out = [...list];
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
  return out;
};
