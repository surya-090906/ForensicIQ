import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAuthenticity } from '../src/api.ts';
import { authenticityStatusText, languages, translator } from '../src/i18n/messages.ts';
import { navigationGroups, navigationPages } from '../src/shell/navGroups.ts';
import { href, parseHash } from '../src/shell/routes.ts';
import { needsAuthenticityReview } from '../src/views/authenticityLogic.ts';

test('status wording is fixed to unresolved specialist review in every locale', () => {
  const unresolved = 'Unresolved - needs specialist review';
  for (const language of Object.keys(languages)) {
    assert.equal(authenticityStatusText(language), translator(language)('authenticityUnresolved'));
    assert.doesNotMatch(authenticityStatusText(language), /authentic|genuine|fake|forged/i);
  }
  for (const input of ['en', 'authentic', 'genuine', 'fake', 'forged', 'toString', null, undefined, { status: 'fake' }]) {
    assert.equal(authenticityStatusText(input), unresolved);
  }
});

test('dashboard flags each item once for a near match or any attention result', () => {
  const clean = {
    exact_duplicate_of: [],
    near_duplicates: [],
    format_checks: [{ result: 'ok' }],
  };
  const attention = { format_checks: [...clean.format_checks, { result: 'attention' }] };
  const near = { near_duplicates: [{ evidence_id: 'synthetic-copy', similarity: 0.81 }] };
  assert.deepEqual([
    clean,
    { ...clean, exact_duplicate_of: ['synthetic-copy'] },
    { ...clean, ...attention },
    { ...clean, ...near },
    { ...clean, ...attention, ...near },
  ].map(needsAuthenticityReview), [false, false, true, true, true]);
});

test('the case route is available in the staff Review group with localized copy', () => {
  assert.deepEqual(parseHash(href('authenticity', 'case/id')), { page: 'authenticity', caseId: 'case/id' });
  for (const role of ['investigator', 'reviewer']) {
    assert.ok(navigationGroups(role).find(([group]) => group === 'review')[1].includes('authenticity'));
  }
  assert.ok(!navigationPages('victim').includes('authenticity'));
  for (const language of Object.keys(languages).filter((language) => language !== 'en')) {
    const t = translator(language);
    for (const key of [
      'authenticity', 'authenticityReviewItems', 'authenticityUnresolved', 'authenticityNoDetection',
      'authenticityNearLimit', 'authenticityTruncated', 'authenticityExact', 'authenticityNear',
      'authenticitySimilarity', 'authenticityNone', 'authenticityFormat', 'authenticityExtension',
      'authenticityParse', 'authenticitySize', 'authenticityCustody', 'authenticityAttention',
      'authenticityOk', 'authenticityPrompts',
    ]) {
      assert.ok(t(key));
      assert.notEqual(t(key), translator('en')(key));
    }
  }
});

test('the review request uses the encoded case scope and preserves truncation and access denial', async (t) => {
  const payload = { items: [], truncated: true, limitations: 'Synthetic limit.' };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
  const token = '0'.repeat(64);
  const signal = new AbortController().signal;
  assert.deepEqual(await getAuthenticity(token, 'case/id', signal), payload);
  const [path, options] = fetch.mock.calls[0].arguments;
  assert.equal(path, '/api/v1/cases/case%2Fid/authenticity');
  assert.equal(options.method, 'GET');
  assert.equal(options.signal, signal);
  assert.equal(options.headers.get('Authorization'), `Bearer ${token}`);
  fetch.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  await assert.rejects(getAuthenticity(token, 'case/id', signal), { status: 404 });
});
