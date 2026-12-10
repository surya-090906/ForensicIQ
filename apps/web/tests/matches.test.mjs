import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getMatches } from '../src/api.ts';
import { filterMatches, summarizeMatches } from '../src/views/matchesLogic.ts';

const items = [
  { tier: 'exact', kind: 'upi_id', reason: 'identical_raw' },
  { tier: 'normalized', kind: 'upi_id', reason: 'same_normalized_value' },
  { tier: 'normalized', kind: 'email', reason: 'same_normalized_value' },
  { tier: 'near', kind: 'phone', reason: 'phone_same_last10' },
];

test('match summaries count every lead by tier, kind and reason', () => {
  const { tier, kind, reason } = summarizeMatches(items);
  assert.deepEqual(Object.fromEntries(tier), { exact: 1, normalized: 2, near: 1 });
  assert.deepEqual(Object.fromEntries(kind), { upi_id: 2, email: 1, phone: 1 });
  assert.equal(reason.get('same_normalized_value'), 2);
  assert.equal(summarizeMatches([]).tier.size, 0);
});

test('match filters combine dimensions and preserve API ordering', () => {
  assert.deepEqual(filterMatches(items, {}), items);
  assert.deepEqual(filterMatches(items, { tier: 'normalized' }), items.slice(1, 3));
  assert.deepEqual(filterMatches(items, { kind: 'upi_id', reason: 'same_normalized_value' }), [items[1]]);
  assert.deepEqual(filterMatches(items, { tier: 'near', kind: 'email' }), []);
});

test('the matches request escapes the case ID and bypasses caches', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ items }));
  const signal = new AbortController().signal;
  assert.deepEqual(await getMatches('a'.repeat(64), 'case/id', signal), { items });
  const [path, init] = fetch.mock.calls[0].arguments;
  assert.equal(path, '/api/v1/cases/case%2Fid/matches');
  assert.equal(init.method, 'GET');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.signal, signal);
});
