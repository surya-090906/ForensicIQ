import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listImports, retryImport, searchAllCases, startImportScan } from '../src/api.ts';
import { languages, translator } from '../src/i18n/messages.ts';
import { pollingDelay } from '../src/pollingLogic.ts';
import { globalSearchHref, href, parseHash } from '../src/shell/routes.ts';
import { canRetryImport, groupImportStatuses, importAdvice, importAdviceItems, ocrAvailability } from '../src/views/importLogic.ts';
import { groupSearchHits } from '../src/views/searchLogic.ts';

test('import status grouping retains server order within each status and limits retry eligibility', () => {
  const files = [
    { id: 'skip', status: 'skipped' },
    { id: 'failure', status: 'failed' },
    { id: 'success', status: 'ingested' },
    { id: 'another', status: 'failed' },
  ];
  assert.deepEqual(groupImportStatuses(files), {
    skipped: [files[0]], failed: [files[1], files[3]], ingested: [files[2]], pending: [],
  });
  assert.deepEqual([...files, { status: 'pending' }].filter((file) => canRetryImport(file.status)), [
    files[0], files[1], files[3],
  ]);
});

test('diagnostics map server reason codes and descriptions to localized advice', () => {
  const reasons = ['ocr_unavailable', 'ocr_failed', 'ocr_no_text', 'unsupported extension or invalid filename',
    'file exceeds the 2 MiB limit', 'parse error'];
  assert.deepEqual(reasons.map(importAdvice), importAdviceItems);
  assert.deepEqual(importAdvice('invalid JSON at line 2: expected value'), importAdvice('parse_error'));
  assert.equal(importAdvice(null), undefined);
  assert.equal(importAdvice('new reason'), undefined);
  assert.equal(ocrAvailability([]), 'unknown');
  assert.equal(ocrAvailability([{ status: 'failed', reason: 'ocr_failed' }]), 'detected');
  assert.equal(ocrAvailability([{ status: 'failed', reason: 'ocr_no_text' }]), 'available');
  assert.equal(ocrAvailability([{ status: 'failed', reason: 'ocr_no_text' },
    { status: 'failed', reason: 'ocr_unavailable' }]), 'missing');
  for (const language of Object.keys(languages)) {
    const t = translator(language);
    assert.ok(t('imports'));
    for (const [reason, advice] of importAdviceItems) {
      assert.ok(t(reason));
      assert.ok(t(advice));
    }
  }
});

test('polling doubles the normal delay on errors and caps it at sixteen times the interval', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 20, 0].map((failures) => pollingDelay(4000, failures)),
    [4000, 8000, 16000, 32000, 64000, 64000, 64000, 4000]);
  assert.equal(pollingDelay(10000, 0), 10000);
});

test('global search groups by case ID and preserves ranked order within and across groups', () => {
  const first = { case_id: 'a', case_title: 'Shared title', observation_id: 'one' };
  const second = { case_id: 'b', case_title: 'Shared title', observation_id: 'two' };
  const third = { case_id: 'a', case_title: 'Shared title', observation_id: 'three' };
  assert.deepEqual(groupSearchHits([first, second, third]), [
    { caseId: 'a', title: 'Shared title', hits: [first, third] },
    { caseId: 'b', title: 'Shared title', hits: [second] },
  ]);
  assert.deepEqual(groupSearchHits([]), []);
  assert.deepEqual(parseHash(globalSearchHref('a & b / +')), { page: 'globalSearch', query: 'a & b / +' });
  for (const page of ['imports', 'auto']) assert.deepEqual(parseHash(href(page)), { page });
});

test('imports accepts disabled snapshots and empty 202s, and global search sends an unscoped query', async (context) => {
  const disabled = {
    enabled: false, dirs: [], last_scan_at: null, scanning: false,
    counts: { ingested: 0, failed: 0, skipped: 0, pending: 0 }, files: [],
  };
  const fetch = context.mock.method(globalThis, 'fetch', async (path) => {
    if (path === '/api/v1/imports') return Response.json(disabled);
    if (path.startsWith('/api/v1/search?')) return Response.json({ hits: [] });
    return new Response(null, { status: 202 });
  });
  const signal = new AbortController().signal;
  const token = 'a'.repeat(64);
  assert.deepEqual(await listImports(token, signal), disabled);
  await startImportScan(token, signal);
  await retryImport(token, 'root/a b', signal);
  assert.deepEqual(await searchAllCases(token, 'a&b', signal), { hits: [] });
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [path, options] }) => [
    path, options.method, options.signal, options.headers.get('Authorization'),
  ]), [
    ['/api/v1/imports', 'GET', signal, `Bearer ${token}`],
    ['/api/v1/imports/scan', 'POST', signal, `Bearer ${token}`],
    ['/api/v1/imports/root%2Fa%20b/retry', 'POST', signal, `Bearer ${token}`],
    ['/api/v1/search?q=a%26b', 'GET', signal, `Bearer ${token}`],
  ]);
});
