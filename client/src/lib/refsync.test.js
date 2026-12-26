import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextRead, refAdd } from './refsync.js';

const o = { win: 100, ahead: 300, step: 100, end: 4000 };

test('reads where the playhead is first, then ahead of it until far enough', () => {
  assert.deepEqual(nextRead([], 1500, o), [1480, 1580]);
  assert.deepEqual(nextRead([[1480, 1580]], 1500, o), [1580, 1680]);
  assert.equal(nextRead([[1480, 1820]], 1500, o), null);
  assert.deepEqual(nextRead([[0, 400], [1480, 1820]], 300, o), [400, 500]); // a seek back reads from there on
});

test('sparse: every third window, and the gap where the shift changes', () => {
  const sparse = { ...o, step: 300 };
  assert.deepEqual(nextRead([[1480, 1580]], 1500, sparse), [1780, 1880]);
  assert.equal(nextRead([[1480, 1580], [1780, 1880]], 1500, sparse), null);
  assert.deepEqual(nextRead([[1480, 1580], [1780, 1880]], 1500, { ...sparse, boundaries: [1700] }), [1580, 1680]);
});

test('stops at the end', () => {
  assert.equal(nextRead([], 4000, o), null);
  assert.deepEqual(nextRead([[3850, 3950]], 3900, o), [3950, 4000]);
});

test('refAdd merges spans and keeps starts sorted without duplicates', () => {
  const store = { starts: [], spans: [] };
  refAdd(store, [100, 200], [{ start: 150 }, { start: 120 }]);
  refAdd(store, [180, 300], [{ start: 150.01 }, { start: 250 }]);
  assert.deepEqual(store.starts, [120, 150, 250]);
  assert.deepEqual(store.spans, [[100, 300]]);
});
