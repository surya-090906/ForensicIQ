import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getGaps, getIndependence } from '../src/api.ts';
import { languages, translator } from '../src/i18n/messages.ts';
import { href, parseHash, subjectHref } from '../src/shell/routes.ts';
import { groupGaps } from '../src/views/gapLogic.ts';
import { byteGroupCount, copyCount } from '../src/views/independenceLogic.ts';

test('gaps group by rule and sort subjects without changing the input', () => {
  const later = { rule_id: 'transaction-single-source', subject_id: 'b' };
  const first = { rule_id: 'single-source-claim', subject_id: 'a' };
  const earlier = { rule_id: later.rule_id, subject_id: 'a' };
  const input = Object.freeze([later, first, earlier]);
  assert.deepEqual(groupGaps(input), [
    { ruleId: first.rule_id, items: [first] },
    { ruleId: later.rule_id, items: [earlier, later] },
  ]);
  assert.deepEqual(groupGaps([]), []);
});

test('hash groups are described as distinct bytes with unverified origin', () => {
  assert.equal(byteGroupCount(translator('en'), '2'), '2 · distinct bytes (origin not verified)');
  for (const language of Object.keys(languages)) {
    const t = translator(language);
    assert.doesNotMatch(byteGroupCount(t, '2'), /independent/i);
    assert.doesNotMatch(copyCount(t, '2'), /independent/i);
    if (language !== 'en') assert.notEqual(t('distinctBytes'), translator('en')('distinctBytes'));
  }
});

test('gap links resolve to the case review view and the intended subjects', () => {
  assert.deepEqual(parseHash(href('gaps', 'case/id')), { page: 'gaps', caseId: 'case/id' });
  for (const page of ['claims', 'ledger']) {
    assert.deepEqual(parseHash(subjectHref(page, 'case/id', 'subject?&')), {
      page, caseId: 'case/id', subjectId: 'subject?&',
    });
  }
});

test('both read requests use the case-scoped contract paths', async (t) => {
  const gaps = { gaps: [] };
  const independence = { groups: [], independent_group_count: 0, limitations: 'Synthetic limitation.' };
  const fetch = t.mock.method(globalThis, 'fetch', async (path) =>
    Response.json(path.endsWith('/gaps') ? gaps : independence));
  const token = '0'.repeat(64);
  const signal = new AbortController().signal;
  assert.deepEqual(await getGaps(token, 'case/id', signal), gaps);
  assert.deepEqual(await getIndependence(token, 'case/id', signal), independence);
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [path, options] }) => [path, options.method]), [
    ['/api/v1/cases/case%2Fid/gaps', 'GET'],
    ['/api/v1/cases/case%2Fid/independence', 'GET'],
  ]);
});
