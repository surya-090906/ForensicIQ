import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { createTask, getHandover, listTasks, transitionTask } from '../src/api.ts';
import { languages, translator } from '../src/i18n/messages.ts';
import { href, parseHash } from '../src/shell/routes.ts';
import { buildHandoverText } from '../src/views/handoverLogic.ts';
import { dependencyOptions, overdueLabel } from '../src/views/taskLogic.ts';

test('only open tasks with a deadline strictly before now are overdue', () => {
  const due_at = '2026-12-09T10:00:00+05:30';
  const now = Date.parse(due_at);
  assert.equal(overdueLabel({ status: 'open', due_at }, now + 1), 'Overdue');
  assert.equal(overdueLabel({ status: 'open', due_at }, now), '');
  assert.equal(overdueLabel({ status: 'open', due_at }, now - 1), '');
  for (const status of ['done', 'cancelled']) {
    assert.equal(overdueLabel({ status, due_at }, now + 1), '');
  }
  assert.equal(overdueLabel({ status: 'open', due_at: null }, now), '');
});

test('local due times retain their wall time and use the deadline’s offset', () => {
  const module = new URL('../src/views/taskLogic.ts', import.meta.url).href;
  const dates = ['2026-01-15T14:30', '2026-07-15T14:30', '2026-03-08T02:30', '2026-02-30T14:30', ''];
  const inZone = (TZ) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `import { localDueToRfc3339 } from ${JSON.stringify(module)};
     console.log(JSON.stringify(${JSON.stringify(dates)}.map(localDueToRfc3339)));`,
  ], { env: { ...process.env, TZ }, encoding: 'utf8' }));
  assert.deepEqual(inZone('America/New_York'), [
    '2026-01-15T14:30:00-05:00', '2026-07-15T14:30:00-04:00', null, null, null,
  ]);
  assert.equal(inZone('Asia/Kolkata')[0], '2026-01-15T14:30:00+05:30');
  assert.equal(inZone('UTC')[0], '2026-01-15T14:30:00+00:00');
});

test('dependency options retain only open tasks in API order', () => {
  const tasks = Object.freeze([
    { id: 'a', status: 'open' }, { id: 'b', status: 'done' },
    { id: 'c', status: 'cancelled' }, { id: 'd', status: 'open' },
  ]);
  assert.deepEqual(dependencyOptions(tasks), [tasks[0], tasks[3]]);
});

test('handover text includes the case snapshot and identifies held funds separately', () => {
  const snapshot = {
    case: { id: 'case-1', title: 'Synthetic case', purpose: 'Review the receipt' },
    generated_at: '2026-12-10T00:00:00Z',
    evidence_count: 2, observation_count: 5, claims: { draft: 1, stale: 1, approved: 0 },
    stale_claims: [{ proposition: 'Receipt matched', stale_reason: 'Source corrected' }],
    open_tasks: [{ title: 'Review receipt', overdue: true, due_at: '2026-12-09T00:00:00Z' }],
    open_reconciliation_exceptions: [{ provider: 'DemoPay', provider_reference: 'ref-1', reason: 'ambiguous', detail: 'Two matches' }],
    recovery: { INR: { loss_minor: 100n, refunded_minor: 10n, held_minor: 30n,
      outstanding_minor: 90n, unaccounted_minor: 60n } },
    audit: { last_sequence: 9, chain_valid: false },
    unresolved_notes: [],
  };
  const format = { date: String, money: (amount, currency) => `${amount} ${currency}`, number: String, overdue: 'Overdue' };
  const summary = buildHandoverText(snapshot, format);
  for (const line of [
    'Synthetic case\n\nCase\ncase-1\nReview the receipt\nGenerated 2026-12-10T00:00:00Z',
    'Evidence: 2\nObservations: 5\nClaims: 1 draft, 1 stale, 0 approved',
    'Receipt matched — Source corrected',
    'Review receipt · Overdue · Due 2026-12-09T00:00:00Z',
    'DemoPay / ref-1 — ambiguous · Two matches',
    'Refunded: 10 INR · Held (not recovered): 30 INR · Outstanding: 90 INR',
    'Audit chain\nInvalid · Last sequence: 9',
  ]) assert.ok(summary.includes(line), line);
  assert.match(buildHandoverText({ ...snapshot, open_tasks: [] }, format), /Open tasks\nNone/);
});

test('task requests use case-scoped URLs and preserve the dependency conflict from the API', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async (path) =>
    path.endsWith('/complete') ? Response.json({ blocked_by: 'blocker' }, { status: 409 })
      : path.endsWith('/cancel') ? new Response(null, { status: 204 }) : Response.json({}));
  const token = '0'.repeat(64);
  const signal = new AbortController().signal;
  const caseId = 'case/id';
  const input = { title: 'Review receipt', due_at: '2026-12-10T12:30:00+05:30', assignee_id: 'demo-investigator' };
  await listTasks(token, caseId, { status: 'open', assignee: 'demo-investigator' }, signal);
  await createTask(token, caseId, input, signal);
  await assert.rejects(transitionTask(token, caseId, 'task/id', 'complete', signal),
    { status: 409, blockedBy: ['blocker'] });
  await transitionTask(token, caseId, 'task/id', 'cancel', signal);
  await getHandover(token, caseId, signal);
  const prefix = '/api/v1/cases/case%2Fid/';
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [path, options] }) => [path, options.method, options.body]), [
    [prefix + 'tasks?status=open&assignee=demo-investigator', 'GET', undefined],
    [prefix + 'tasks', 'POST', JSON.stringify(input)],
    [prefix + 'tasks/task%2Fid/complete', 'POST', undefined],
    [prefix + 'tasks/task%2Fid/cancel', 'POST', undefined],
    [prefix + 'handover', 'GET', undefined],
  ]);
  for (const page of ['tasks', 'handover']) assert.deepEqual(parseHash(href(page, caseId)), { page, caseId });
});

test('all eight locales supply the new navigation and dashboard labels', () => {
  for (const language of Object.keys(languages).filter((language) => language !== 'en')) {
    for (const label of ['tasks', 'handover', 'openTasks', 'overdueTasks', 'overdue']) {
      assert.notEqual(translator(language)(label), translator('en')(label));
    }
  }
});
