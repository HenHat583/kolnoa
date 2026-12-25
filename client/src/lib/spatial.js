// D-pad navigation for TV remotes: arrow keys move focus to the nearest focusable element in that direction.
// Full-screen players own the arrows (seek / zap) unless focus is inside their controls or a menu.
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), select, textarea, [tabindex]:not([tabindex="-1"])';
const DIRS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

const visible = (el) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.closest('[hidden]');
};

export function candidates(root = document) {
  // An open menu / dialog traps focus.
  const trap = document.querySelector('.menu, .modal, .popover');
  return [...(trap || root).querySelectorAll(FOCUSABLE)].filter(visible);
}

// Best element in direction [dx, dy] from rect `from`: in front of it, nearest, preferring alignment.
// Left/right stay inside the current row (vertical overlap) — except left, which may escape to the side nav.
export function pick(from, list, [dx, dy]) {
  if (dx) {
    const sameRow = list.filter((el) => { const r = el.getBoundingClientRect(); return Math.min(r.bottom, from.bottom) - Math.max(r.top, from.top) > Math.min(r.height, from.height) * 0.3; });
    const hit = pickIn(from, sameRow, [dx, dy]);
    return hit || (dx < 0 ? pickIn(from, list, [dx, dy]) : null);
  }
  return pickIn(from, list, [dx, dy]);
}

function pickIn(from, list, [dx, dy]) {
  const fc = { x: from.left + from.width / 2, y: from.top + from.height / 2 };
  let best = null, bestScore = Infinity;
  for (const el of list) {
    const r = el.getBoundingClientRect();
    const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    const ahead = dx ? (c.x - fc.x) * dx : (c.y - fc.y) * dy;
    const edge = dx ? (dx > 0 ? r.left - from.right : from.left - r.right) : (dy > 0 ? r.top - from.bottom : from.top - r.bottom);
    if (ahead <= (dx ? from.width : from.height) / 2 || edge < -Math.min(r.width, r.height) / 2) continue; // must be clearly beyond us
    const side = dx ? Math.abs(c.y - fc.y) : Math.abs(c.x - fc.x);
    const overlap = dx ? Math.max(0, Math.min(r.bottom, from.bottom) - Math.max(r.top, from.top)) : Math.max(0, Math.min(r.right, from.right) - Math.max(r.left, from.left));
    const score = Math.max(0, edge) + side * (overlap > 0 ? 0.3 : 2);
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

export function focusEl(el) {
  if (!el) return;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
}

// Start where the content is: the first poster / channel / stream / tile, else the first control.
const PRIMARY = ['.ch-row.on .ch-main', '.ch-main', '.poster', '.actions .btn.primary', '.play-card a', '.episode a', '.profile-tile', '.rec-row button', '.addon-card button', '.group a'];
export function focusFirst(scope = document.querySelector('main') || document) {
  const all = [...scope.querySelectorAll(FOCUSABLE)].filter((x) => visible(x) && !x.closest('.topbar'));
  for (const sel of PRIMARY) { const hit = all.find((x) => x.matches(sel)); if (hit) return focusEl(hit); }
  focusEl(all[0]);
}

export function enableSpatialNav() {
  document.documentElement.classList.add('kn-tv');
  addEventListener('keydown', (e) => {
    const dir = DIRS[e.key];
    if (!dir || e.defaultPrevented) return;
    const a = document.activeElement;
    const player = document.querySelector('.player:not(.preview), .watch');
    if (player && !a?.closest('.player-bottom, .live-controls, .menu, .error-box, .player-top')) return; // players handle arrows
    if (a?.matches('input[type=range]') && dir[0] && !e.repeat) return; // left/right adjusts sliders
    if (a?.matches('input:not([type=range]), textarea') && dir[0]) return; // caret movement
    let list = candidates();
    // Up/down never wander into (or out of) the side nav; only left enters it and right leaves it.
    const inNav = !!a?.closest('.nav');
    if (dir[1]) list = list.filter((x) => !!x.closest('.nav') === inNav || x === a);
    const from = a && a !== document.body && list.includes(a) ? a.getBoundingClientRect() : null;
    const next = from ? pick(from, list.filter((x) => x !== a), dir) : list.find((x) => !x.closest('.nav')) || list[0];
    if (next) { e.preventDefault(); focusEl(next); }
  }, true);
  // New page → focus its first control so the remote has somewhere to start.
  addEventListener('hashchange', () => setTimeout(() => { if (!document.querySelector('.player:not(.preview), .watch')) focusFirst(); }, 300));
  setTimeout(() => focusFirst(), 800);
}
