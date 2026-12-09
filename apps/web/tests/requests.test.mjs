import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRequest, getRequest, listRequests, transitionRequest } from '../src/api.ts';
import { languages, translator } from '../src/i18n/messages.ts';
import { href, parseHash } from '../src/shell/routes.ts';
import { allowedRequestActions, isOpenRequest, requestActionLabels, requestOverdueLabel } from '../src/views/requestLogic.ts';
import { localDueToRfc3339 } from '../src/views/taskLogic.ts';

test('allowed request actions follow every status and demo role', () => {
  const matrix = [
    ['draft', ['submit'], []], ['pending_approval', [], ['approve', 'reject']],
    ['approved', ['mock-send'], []], ['rejected', [], []], ['sent_mock', ['acknowledge'], []],
    ['acknowledged', ['response'], []], ['responded', ['close'], []], ['closed', [], []],
  ];
  for (const [status, investigator, reviewer] of matrix) {
    const request = { status, created_by: 'demo-investigator', approved_by: 'demo-reviewer' };
    assert.deepEqual(allowedRequestActions(request, 'investigator'), investigator, status);
    assert.deepEqual(allowedRequestActions(request, 'reviewer'), reviewer, status);
    assert.deepEqual(allowedRequestActions(request, ''), [], status);
  }
  assert.deepEqual(allowedRequestActions({ status: 'draft', created_by: 'someone-else' }, 'investigator'), []);
  assert.deepEqual(allowedRequestActions({ status: 'pending_approval', created_by: 'demo-reviewer' }, 'reviewer'), []);
  assert.deepEqual(allowedRequestActions({ status: 'approved', approved_by: null }, 'investigator'), []);
});

test('overdue wording follows the server flag and responded requests can still be closed', () => {
  assert.equal(requestOverdueLabel({ overdue: true }), 'Overdue');
  assert.equal(requestOverdueLabel({ overdue: true }, 'मुदत उलटली'), 'मुदत उलटली');
  assert.equal(requestOverdueLabel({ overdue: false }), '');
  assert.equal(isOpenRequest('responded'), true);
  assert.equal(isOpenRequest('rejected'), false);
  assert.equal(isOpenRequest('closed'), false);
});

test('request due date includes the local offset for that date', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'Asia/Kolkata';
    assert.equal(localDueToRfc3339('2030-07-05T12:30'), '2030-07-05T12:30:00+05:30');
    process.env.TZ = 'America/New_York';
    assert.equal(localDueToRfc3339('2030-07-05T12:30'), '2030-07-05T12:30:00-04:00');
    assert.equal(localDueToRfc3339('2030-01-05T12:30'), '2030-01-05T12:30:00-05:00');
    assert.equal(localDueToRfc3339('2030-03-10T02:30'), undefined);
    assert.equal(localDueToRfc3339('2030-02-30T12:30'), undefined);
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});

test('request action labels describe a simulation in every locale', () => {
  const en = translator('en');
  assert.equal(en(requestActionLabels['mock-send']), 'Record simulated send');
  assert.equal(en('requestDemo'), 'Demo mode: sending is simulated. Nothing is transmitted to any institution.');
  for (const language of Object.keys(languages)) {
    const t = translator(language);
    for (const label of Object.values(requestActionLabels)) {
      assert.doesNotMatch(t(label), /\b(?:send|transmit|deliver|dispatch|forward)\s+(?:to|request|now)\b/i);
      if (language !== 'en') assert.notEqual(t(label), en(label));
    }
    if (language !== 'en') assert.notEqual(t('requestDemo'), en('requestDemo'));
  }
});

test('request routes encode scope and preserve the API payloads and status codes', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (_path, options) => {
    if (options.body && JSON.parse(options.body).decision === 'reject') return new Response(null, { status: 409 });
    if (options.body && JSON.parse(options.body).note === 'forbidden') return new Response(null, { status: 403 });
    if (options.body && JSON.parse(options.body).note === 'invalid') return new Response(null, { status: 422 });
    return Response.json({});
  });
  const token = '0'.repeat(64);
  const signal = new AbortController().signal;
  const draft = { recipient_kind: 'bank', recipient_name: 'Synthetic Bank', purpose: 'Review a synthetic record',
    legal_authority: 'Synthetic authority', scope: 'One synthetic record', due_at: '2030-07-05T12:30:00+05:30' };
  await listRequests(token, 'case/id', signal);
  await getRequest(token, 'case/id', 'request/id', signal);
  await createRequest(token, 'case/id', draft, signal);
  await transitionRequest(token, 'case/id', 'request/id', { action: 'mock-send' }, signal);
  await assert.rejects(transitionRequest(token, 'case/id', 'request/id',
    { action: 'decision', decision: 'reject', reason: 'Synthetic review' }, signal), { status: 409 });
  await assert.rejects(transitionRequest(token, 'case/id', 'request/id',
    { action: 'acknowledge', note: 'forbidden' }, signal), { status: 403 });
  await assert.rejects(transitionRequest(token, 'case/id', 'request/id',
    { action: 'response', note: 'invalid' }, signal), { status: 422 });
  const base = '/api/v1/cases/case%2Fid/requests';
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [path, options] }) => [
    path, options.method, options.body && JSON.parse(options.body),
  ]), [
    [base, 'GET', undefined], [`${base}/request%2Fid`, 'GET', undefined], [base, 'POST', draft],
    [`${base}/request%2Fid/mock-send`, 'POST', undefined],
    [`${base}/request%2Fid/decision`, 'POST', { decision: 'reject', reason: 'Synthetic review' }],
    [`${base}/request%2Fid/acknowledge`, 'POST', { note: 'forbidden' }],
    [`${base}/request%2Fid/response`, 'POST', { note: 'invalid' }],
  ]);
  assert.deepEqual(parseHash(href('requests', 'case/id')), { page: 'requests', caseId: 'case/id' });
});
