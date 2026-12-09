import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateCertificateDraft, getManifest } from '../src/api.ts';
import { translator } from '../src/i18n/messages.ts';
import { href, parseHash } from '../src/shell/routes.ts';
import { buildDraftText } from '../src/views/certificateDraftLogic.ts';
import { integritySummary, manifestFilename, shortenHash } from '../src/views/manifestLogic.ts';

test('shortens a SHA-256 while preserving both ends', () => {
  assert.equal(shortenHash(`01234567${'a'.repeat(48)}89abcdef`), '01234567…89abcdef');
  assert.equal(shortenHash('0123456789abcdef'), '0123456789abcdef');
});

test('selects integrity wording and counts only missing or mismatched originals', () => {
  assert.equal(integritySummary({ all_verified: true, items: [] }), 'All originals verified');
  const items = [{ integrity: 'verified' }, { integrity: 'missing' }, { integrity: 'mismatch' }];
  assert.equal(integritySummary({ all_verified: false, items: items.slice(0, 2) }),
    'Integrity problem: 1 item mismatch or missing');
  assert.equal(integritySummary({ all_verified: false, items }),
    'Integrity problem: 2 items mismatch or missing');
});

test('manifest filename retains case and generation time with filesystem-safe separators', () => {
  assert.equal(manifestFilename('case/123', '2026-03-01T10:15:00.000Z'),
    'manifest-case-123-2026-03-01T10-15-00.000Z.json');
});

test('draft text includes the full Part A, the Part B placeholder and every server notice', () => {
  const notices = [
    'This is a drafting aid. It is not a certificate and has not been signed.',
    'Section 63(4) BSA certificates require completion by authorized persons; legal review is required.',
    'ForensicIQ does not certify admissibility.',
    'Extra server notice.',
  ];
  const hash = 'a'.repeat(64);
  const text = buildDraftText({
    draft: true, status: 'draft_not_issued', notices,
    part_a: {
      description_of_record: 'synthetic.txt (text/plain, 4 bytes)',
      hash_algorithm: 'SHA-256', hash_value: hash,
      collected_at: '2026-03-01T10:15:00Z', collected_by: 'demo-investigator',
      custody_events: [{ sequence: 1, kind: 'collected', actor_id: 'demo-investigator', recorded_at: '2026-03-01T10:15:00Z' }],
      source_notes: 'Synthetic evidence',
    },
    part_b: { status: 'to_be_completed_by_authorized_expert', fields: [] },
  });
  assert.match(text, /^DRAFT/);
  for (const line of [...notices, 'Part A', 'Description of record: synthetic.txt (text/plain, 4 bytes)',
    'Hash algorithm: SHA-256', `Hash value: ${hash}`, 'Collected at: 2026-03-01T10:15:00Z',
    'Collected by: demo-investigator', 'Source notes: Synthetic evidence',
    '1. collected · demo-investigator · 2026-03-01T10:15:00Z',
    'Part B to be completed by an authorized expert']) {
    assert.ok(text.split('\n').includes(line), line);
  }
});

test('manifest route and localized shell label are available', () => {
  assert.deepEqual(parseHash(href('manifest', 'case/id')), { page: 'manifest', caseId: 'case/id' });
  for (const language of ['hi', 'ta', 'te', 'kn', 'ml', 'bn', 'mr']) {
    assert.notEqual(translator(language)('manifest'), translator('en')('manifest'));
  }
});

test('manifest and draft requests are scoped and preserve certificate error details', async (t) => {
  const responses = [
    Response.json({ items: [], all_verified: true }),
    Response.json({ integrity: 'missing' }, { status: 409 }),
    new Response('Investigator role required.', { status: 403 }),
    new Response(null, { status: 403 }),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  const token = '0'.repeat(64);
  const signal = new AbortController().signal;
  assert.deepEqual(await getManifest(token, 'case/id', signal), { items: [], all_verified: true });
  const generate = () => generateCertificateDraft(token, 'case/id', 'evidence/id', signal);
  await assert.rejects(generate, { status: 409, integrity: 'missing' });
  await assert.rejects(generate, { status: 403, message: 'Investigator role required.' });
  await assert.rejects(generate, { status: 403, message: /^Access denied/ });
  const [[manifest, get], [draft, post]] = fetch.mock.calls.map((call) => call.arguments);
  assert.equal(manifest, '/api/v1/cases/case%2Fid/manifest');
  assert.equal(draft, '/api/v1/cases/case%2Fid/evidence/evidence%2Fid/certificate-draft');
  assert.equal(get.method, 'GET');
  assert.equal(post.method, 'POST');
  assert.equal(post.body, undefined);
});
