import { test } from 'node:test';
import assert from 'node:assert/strict';
import { organize, applyOrder, move, ALL, FAV } from './tv.js';

const ch = (id, group, num = 0) => ({ id, name: id, group, num });
const channels = [ch('a', 'News', 1), ch('b', 'News', 2), ch('c', 'Sports', 3), ch('d', 'Adult', 4), ch('e', 'Kids', 5)];

test('applyOrder keeps unknown items in original order', () => {
  assert.deepEqual(applyOrder(['x', 'y', 'z', 'w'], ['z', 'x']), ['z', 'x', 'y', 'w']);
});

test('custom group + channel order, hidden, favourites, numbers', () => {
  const tv = { groupOrder: ['Sports'], channelOrder: { News: ['b'] }, hiddenGroups: ['Kids'], hidden: ['a'], favorites: ['c', 'a'], numbers: { c: 100 } };
  const o = organize(channels, tv);
  assert.deepEqual(o.groups, ['Sports', 'News', 'Adult']);
  assert.deepEqual(o.lists.News.map((c) => c.id), ['b']);
  assert.deepEqual(o.lists[ALL].map((c) => c.id), ['c', 'b', 'd']);
  assert.deepEqual(o.lists[FAV].map((c) => c.id), ['c']); // hidden 'a' not shown
  assert.equal(o.numberOf('c'), 100);
  assert.equal(o.byNumber(2).id, 'b');
});

test('edit mode shows hidden; kids drops adult groups', () => {
  const tv = { hiddenGroups: ['Kids'], hidden: ['a'] };
  assert.deepEqual(organize(channels, tv, { edit: true }).lists.News.map((c) => c.id), ['a', 'b']);
  assert.ok(organize(channels, tv, { edit: true }).groups.includes('Kids'));
  assert.ok(!organize(channels, {}, { kids: true }).groups.includes('Adult'));
});

test('a custom number wins over provider and position numbers', () => {
  const list = [ch('x', 'A', 12), ch('y', 'A'), ch('z', 'A'), ch('w', 'A', 3)];
  const o = organize(list, { numbers: { z: 12 } });
  assert.equal(o.byNumber(12).id, 'z');
  assert.equal(o.numberOf('x'), 1); // lost 12, takes the next free from its position
  assert.equal(o.numberOf('y'), 2);
  assert.equal(o.numberOf('w'), 3);
  assert.equal(new Set(list.map((c) => o.numberOf(c.id))).size, list.length);
});

test('move', () => assert.deepEqual(move(['a', 'b', 'c'], 2, 0), ['c', 'a', 'b']));
