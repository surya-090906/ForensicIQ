import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  approveVictimUpdate, createComplaint, createVictimUpdate, getComplaint, isVictimToken,
  listStaffComplaints, openComplaintCase, submitComplaint,
} from '../src/api.ts';
import { languages, translator } from '../src/i18n/messages.ts';
import { navigationGroups, navigationPages } from '../src/shell/navGroups.ts';
import { complaintHref, href, parseHash } from '../src/shell/routes.ts';
import { currencyDigits, parseAmount, readDraft, saveDraft } from '../src/views/complaintLogic.ts';

test('amount parsing accepts Indian and Western grouping and preserves the full positive i64 range', () => {
  for (const amount of ['100000.50', '100,000.50', '1,00,000.50']) {
    assert.equal(parseAmount(amount), 10000050n);
  }
  assert.equal(parseAmount(' 0.01 '), 1n);
  assert.equal(parseAmount('1.001', currencyDigits('KWD')), 1001n);
  assert.equal(parseAmount('25', currencyDigits('JPY')), 25n);
  assert.equal(parseAmount('92,23,37,20,36,85,47,758.07'), 9223372036854775807n);
  for (const amount of ['', '0.00', '12abc', '+1', '-1', '1e3', '1,00.00', '1,000,00,000',
    '1.001', '1.', '1 000', '1,00,000.50\nfoo', '92233720368547758.08']) {
    assert.equal(parseAmount(amount), undefined, amount);
  }
  assert.equal(parseAmount('12.0', currencyDigits('JPY')), undefined);
});

test('draft storage restores exact strings and a server draft ID, ignores malformed data, and clears on submit', () => {
  let saved;
  const storage = {
    getItem: () => saved ?? null,
    setItem: (_, value) => { saved = value; },
    removeItem: () => { saved = undefined; },
  };
  const empty = readDraft('hi', storage);
  const draft = { ...empty, unknown: true, language: 'bn', summary: 'Synthetic example',
    incident: ' last weekend ', amount: '1,00,000.50', serverId: '27f1a693-2325-4bfe-a739-29d2faa2879e' };
  assert.equal(empty.language, 'hi');
  assert.equal(saveDraft(draft, storage), true);
  assert.deepEqual(readDraft('en', storage), draft);
  assert.equal(saveDraft(null, storage), true);
  assert.deepEqual(readDraft('hi', storage), empty);
  for (const value of ['bad JSON', '{}', 'null', JSON.stringify({ ...draft, language: 'xx' }),
    JSON.stringify({ ...draft, unknown: 'yes' }), JSON.stringify({ ...draft, serverId: '../other' })]) {
    saved = value;
    assert.deepEqual(readDraft('hi', storage), empty);
  }
  const blocked = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('blocked'); },
    removeItem() { throw new Error('blocked'); },
  };
  assert.deepEqual(readDraft('hi', blocked), empty);
  assert.equal(saveDraft(draft, blocked), false);
  assert.equal(saveDraft(null, blocked), false);
});

test('portal routes round-trip IDs and navigation only exposes pages for the current role', () => {
  assert.deepEqual(parseHash(href('victimNew')), { page: 'victimNew' });
  assert.deepEqual(parseHash(complaintHref('id /% x')), { page: 'victimDetail', complaintId: 'id /% x' });
  assert.deepEqual(parseHash('#/victim/complaints/id/extra'), { page: 'home' });
  assert.deepEqual(navigationPages('victim'), ['victimNew', 'victimList']);
  for (const role of ['', 'investigator', 'reviewer']) {
    assert.equal(navigationPages(role).includes('victimNew'), false);
    assert.equal(navigationPages(role).includes('victimList'), false);
    assert.equal(navigationGroups(role).find(([group]) => group === 'workspace')[1].includes('complaints'), true);
  }
  for (const language of Object.keys(languages)) {
    const t = translator(language);
    assert.match(t('officialNotice'), /\{phone\}.*\{site\}/);
    if (language !== 'en') assert.notEqual(t('victimNew'), translator('en')('victimNew'));
  }
});

test('complaint requests match scoped endpoints, integer bodies and empty responses', async (t) => {
  const reply = [
    Response.json({ items: [] }), new Response(null, { status: 403 }), new Response(null, { status: 401 }),
    Response.json({ id: 'a/b' }, { status: 201 }), Response.json({ status: 'submitted' }),
    Response.json({ updates: [{ id: 'approved' }], guidance: [] }), Response.json({ items: [] }),
    Response.json({ case_id: 'c/d' }, { status: 409 }), Response.json({ id: 'u/v', status: 'draft' }, { status: 201 }),
    new Response(null, { status: 204 }),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => reply.shift());
  const token = '0'.repeat(64);
  const signal = new AbortController().signal;
  assert.equal(await isVictimToken(token, signal), true);
  assert.equal(await isVictimToken(token, signal), false);
  await assert.rejects(isVictimToken(token, signal), { status: 401 });
  const input = { language: 'hi', summary: 'Fictional "summary"', incident_at_text: ' last weekend ',
    amount_minor: 9223372036854775807n, currency: 'INR' };
  const complaint = await createComplaint(token, input, signal);
  await submitComplaint(token, complaint.id, '', signal);
  assert.deepEqual((await getComplaint(token, complaint.id, signal)).updates, [{ id: 'approved' }]);
  await listStaffComplaints(token, signal);
  const caseId = await openComplaintCase(token, complaint.id, signal);
  const { id } = await createVictimUpdate(token, caseId, { complaint_id: complaint.id,
    message: 'Synthetic update', language: 'hi' }, signal);
  assert.equal(await approveVictimUpdate(token, caseId, id, signal), undefined);
  const calls = fetch.mock.calls.map(({ arguments: [url, options] }) => ({
    url, method: options.method, body: options.body, credential: options.headers.get('Authorization'),
  }));
  const victimPath = '/api/v1/victim/complaints';
  assert.deepEqual(calls.map(({ method, url }) => [method, url]), [
    ['GET', victimPath], ['GET', victimPath], ['GET', victimPath],
    ['POST', victimPath], ['POST', victimPath + '/a%2Fb/submit'], ['GET', victimPath + '/a%2Fb'],
    ['GET', '/api/v1/complaints'], ['POST', '/api/v1/complaints/a%2Fb/open-case'],
    ['POST', '/api/v1/cases/c%2Fd/updates'], ['POST', '/api/v1/cases/c%2Fd/updates/u%2Fv/approve'],
  ]);
  assert.match(calls[3].body, /"amount_minor":9223372036854775807[}]/);
  assert.equal(JSON.parse(calls[3].body).incident_at_text, input.incident_at_text);
  assert.deepEqual(JSON.parse(calls[4].body), {});
  assert.deepEqual(JSON.parse(calls[8].body), { complaint_id: 'a/b', message: 'Synthetic update', language: 'hi' });
  assert.ok(calls.every((call) => call.credential === 'Bearer ' + token));
});
