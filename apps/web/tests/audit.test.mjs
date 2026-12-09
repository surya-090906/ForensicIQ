import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAudit, verifyAudit } from '../src/api.ts';
import { href, parseHash } from '../src/shell/routes.ts';
import { filterAuditEvents, nextAuditCursor } from '../src/views/auditLogic.ts';

test('audit filters loaded events by exact action without changing order or the source', () => {
  const events = [
    { sequence: 1, action: 'claim.created' },
    { sequence: 2, action: 'evidence.created' },
    { sequence: 3, action: 'claim.created' },
  ];
  assert.deepEqual(filterAuditEvents(events, 'claim.created'), [events[0], events[2]]);
  assert.deepEqual(filterAuditEvents(events, 'claim'), []);
  assert.deepEqual(filterAuditEvents(events, ''), events);
  assert.equal(events.length, 3);
});

test('audit advances only with a valid server cursor matching the unfiltered page tail', () => {
  const events = [{ sequence: 4 }, { sequence: 6 }];
  assert.equal(nextAuditCursor({ events, next_after: 6 }, 3), 6);
  for (const next_after of [null, 3, 4, 6.5, 7]) {
    assert.equal(nextAuditCursor({ events, next_after }, 3), null);
  }
  assert.equal(nextAuditCursor({ events, next_after: 6 }, 6), null);
  assert.equal(nextAuditCursor({ events: [], next_after: 6 }, 3), null);
});

test('audit requests and hash route stay scoped to the encoded case ID', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({}));
  const signal = new AbortController().signal;
  const token = '0'.repeat(64);
  await getAudit(token, 'case/id', signal);
  await getAudit(token, 'case/id', signal, 50);
  await verifyAudit(token, 'case/id', signal);
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [path, options] }) => [path, options.method]), [
    ['/api/v1/cases/case%2Fid/audit?after=0&limit=50', 'GET'],
    ['/api/v1/cases/case%2Fid/audit?after=50&limit=50', 'GET'],
    ['/api/v1/cases/case%2Fid/audit/verify', 'GET'],
  ]);
  assert.deepEqual(parseHash(href('audit', 'case/id')), { page: 'audit', caseId: 'case/id' });
});
