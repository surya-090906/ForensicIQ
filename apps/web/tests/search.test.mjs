import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchCase } from '../src/api.ts';
import { languages, translator } from '../src/i18n/messages.ts';
import { parseHash, searchHref } from '../src/shell/routes.ts';
import { mergeSearchPages, snippetSegments } from '../src/views/searchLogic.ts';

test('snippet highlighting preserves text and treats metacharacters literally', () => {
  assert.deepEqual(snippetSegments('<b> C++ a.b [x] aXb Ä ä', ['c++', 'a.b', '[x]', 'ä', '']), [
    { text: '<b> ', matched: false },
    { text: 'C++', matched: true },
    { text: ' ', matched: false },
    { text: 'a.b', matched: true },
    { text: ' ', matched: false },
    { text: '[x]', matched: true },
    { text: ' aXb Ä ', matched: false },
    { text: 'ä', matched: true },
  ]);
  assert.deepEqual(snippetSegments('', ['abc']), []);
});

test('snippet highlighting covers overlapping occurrences in either term order', () => {
  for (const terms of [['aba', 'bab'], ['bab', 'aba'], ['aba']]) {
    assert.deepEqual(snippetSegments('…ABABA!', terms), [
      { text: '…', matched: false },
      { text: 'ABABA', matched: true },
      { text: '!', matched: false },
    ]);
  }
});

test('search hash parses a query and round trips reserved characters', () => {
  assert.deepEqual(parseHash(searchHref('case/id', '+12 / a&b?# % தமிழ்')), {
    page: 'search', caseId: 'case/id', query: '+12 / a&b?# % தமிழ்',
  });
  assert.deepEqual(parseHash('#/cases/c/search?q=one+two&ignored=yes'), {
    page: 'search', caseId: 'c', query: 'one two',
  });
  assert.deepEqual(parseHash('#/cases/c/search'), { page: 'search', caseId: 'c' });
  assert.equal(parseHash('#/cases/c/lookup?q=one').query, undefined);
});

test('cursor pages preserve hit order and deduplicate hits and repeated identifiers', () => {
  const first = { observation_id: 'a', snippet: 'first' };
  const second = { observation_id: 'b', snippet: 'second' };
  const identifier = { id: 'email-1' };
  const otherIdentifier = { id: 'email-2' };
  const previous = mergeSearchPages(null, {
    hits: [first, first], identifier_matches: [identifier], next_cursor: 'opaque',
  });
  assert.equal(previous.next_cursor, 'opaque');
  assert.deepEqual(mergeSearchPages(previous, {
    hits: [second, { ...first, snippet: 'overlap' }, second],
    identifier_matches: [identifier, otherIdentifier, otherIdentifier], next_cursor: null,
  }), { hits: [first, second], identifier_matches: [identifier, otherIdentifier], next_cursor: null });
});

test('case search forwards literal filters, the opaque cursor, and cancellation', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    hits: [], identifier_matches: [], next_cursor: null,
  }));
  const signal = new AbortController().signal;
  await searchCase('0'.repeat(64), 'case/id', {
    q: '+a&b', evidence_id: 'file/id', filename: 'a%_\\', after: '1.id.00.obs',
  }, signal);
  const [path, options] = fetch.mock.calls[0].arguments;
  const [route, query] = path.split('?');
  assert.equal(route, '/api/v1/cases/case%2Fid/search');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(query)), {
    q: '+a&b', evidence_id: 'file/id', filename: 'a%_\\', after: '1.id.00.obs',
  });
  assert.equal(options.signal, signal);
});

test('search labels are available in all supported languages', () => {
  const english = translator('en');
  for (const language of Object.keys(languages).filter((language) => language !== 'en')) {
    const t = translator(language);
    for (const key of ['search', 'searchExact', 'searchValue', 'searchLength']) {
      assert.notEqual(t(key), english(key));
    }
  }
});
