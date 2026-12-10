import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  csv, filterHash, filterRows, makeRows, moneyValue, pairValue, readFilters, sharedIdentifiers,
  totalsByCurrency, validFilters,
} from '../src/dashboard/dashboardLogic.ts';
import { parseHash } from '../src/shell/routes.ts';

const amounts = {
  loss_minor: 75000n, refunded_minor: 15000n, held_minor: 25000n,
  outstanding_minor: 60000n, unaccounted_minor: 35000n,
};
const data = {
  evidence: [{ id: 'a', filename: 'first.csv' }, { id: 'b', filename: 'other.txt' }, { id: 'c', filename: 'third.csv' }],
  manifest: { items: [{ id: 'a', media_type: 'text/csv', integrity: 'verified' }, { id: 'b', media_type: 'text/plain', integrity: 'missing' }]
    .map((item) => ({ ...item, filename: item.id === 'a' ? 'first.csv' : 'other.txt' })) },
  timeline: { events: [
    { evidence_id: 'a', observation_id: 'oa', raw: 'known', utc: '2026-03-01T04:45:04Z' },
    { evidence_id: 'b', observation_id: 'ob', raw: 'unknown', utc: null },
    { evidence_id: 'a', observation_id: 'oa2', raw: 'unknown in same evidence', utc: null },
  ] },
  ledger: { transactions: [
    { id: 'tx', provider_reference: 'TX-1', sources: [{ observation_id: 'oa', evidence_id: 'a' }] },
    { id: 'tx2', provider_reference: 'TX-2', sources: [{ observation_id: 'ob', evidence_id: 'b' }] },
  ], open_exceptions: [] },
  recovery: { transactions: [
    { ...amounts, transaction_id: 'tx', currency: 'INR' },
    { ...amounts, held_minor: 0n, unaccounted_minor: 60000n, transaction_id: 'tx2', currency: 'USD' },
  ] },
  identifiers: { items: [
    { id: 'i1', kind: 'phone', raw: '555', normalized: '555', evidence_id: 'a', observation_id: 'oa' },
    { id: 'i2', kind: 'phone', raw: '555', normalized: '555', evidence_id: 'b', observation_id: 'ob' },
    { id: 'i3', kind: 'phone', raw: '555', normalized: '555', evidence_id: 'a', observation_id: 'oa2' },
    { id: 'i4', kind: 'phone', raw: '556', normalized: '556', evidence_id: 'a', observation_id: 'oa3' },
  ] },
  claims: [{ id: 'claim', proposition: 'Review source', sources: [{ observation_id: 'oa' }], status: 'draft' }],
  findings: { findings: [{ rule_id: 'shared', review_status: 'unreviewed', summary: 'Lead', evidence_ids: ['a', 'b'] }] },
  tasks: { items: [{ id: 'task', title: 'Review', status: 'open' }] },
  handover: { open_tasks: [{ id: 'task', overdue: true }] },
  requests: { items: [] }, gaps: { gaps: [] }, authenticity: { items: [] }, matches: { items: [] },
};

test('selecting a match tier filters match records and keeps their linked evidence', () => {
  const observations = [
    { evidence_id: 'a', observation_id: 'oa' },
    { evidence_id: 'b', observation_id: 'ob' },
  ];
  const all = makeRows({ ...data, matches: { items: [
    { tier: 'exact', values: ['****1234'], observations },
    { tier: 'normalized', values: ['ALICE@example.test', 'alice@example.test'], observations },
  ] } });
  const filters = { matchTier: 'exact' };
  assert.deepEqual(validFilters(readFilters(filterHash(filters, 'case')), all), filters);
  const rows = filterRows(all, filters);
  assert.deepEqual(rows.filter((row) => row.domain === 'matches').map((row) => row.label), ['****1234']);
  assert.deepEqual(rows.filter((row) => row.domain === 'evidence').map((row) => row.id), ['a', 'b']);
});

test('money selection joins only linked records and keeps held in outstanding', () => {
  const all = makeRows(data);
  const rows = filterRows(all, { money: moneyValue('INR', 'held_minor') });
  assert.deepEqual(totalsByCurrency(rows), [['INR', amounts]]);
  assert.deepEqual(rows.filter((row) => row.domain === 'evidence').map((row) => row.id), ['a']);
  assert.equal(rows.some((row) => row.domain === 'claims'), true);
  assert.equal(rows.some((row) => row.domain === 'tasks'), false);
  assert.equal(totalsByCurrency(all).length, 2);
  assert.deepEqual(filterRows(all, { money: moneyValue('USD', 'held_minor') }), []);
});

test('UTC slicer excludes unknown events even in evidence with a known event', () => {
  const all = makeRows(data);
  const specified = filterRows(all, { from: '2026-03-01', to: '2026-03-01' });
  assert.deepEqual(specified.filter((row) => row.domain === 'timeline').map((row) => row.label), ['known']);
  assert.equal(filterRows(all, { month: '' }).filter((row) => row.domain === 'timeline').length, 2);
  assert.deepEqual(filterRows(all, { month: '', from: '2026-03-01' }).filter((row) => row.domain === 'timeline'), []);
});

test('a shared lead requires distinct evidence in the filtered view', () => {
  const all = makeRows(data);
  assert.deepEqual([...sharedIdentifiers(all)], [pairValue('phone', '555')]);
  const rows = filterRows(all, { evidenceType: 'text/csv' });
  assert.deepEqual([...sharedIdentifiers(rows)], []);
  assert.equal(rows.some((row) => row.domain === 'claims'), true);
  assert.equal(all.find((row) => row.domain === 'tasks').priority, '');
  assert.equal(all.find((row) => row.domain === 'tasks').overdue, true);
});

test('hash round trips case and filters, ignoring invalid values', () => {
  const all = makeRows(data);
  const hash = filterHash({ month: '', evidenceType: 'text/csv' }, 'case 1');
  assert.deepEqual(parseHash(hash), { page: 'home', caseId: 'case 1' });
  assert.deepEqual(validFilters(readFilters(hash), all), { month: '', evidenceType: 'text/csv' });
  assert.deepEqual(readFilters('#/?f=broken'), {});
  assert.deepEqual(validFilters({ from: '2026-02-31', to: '2026-03-31', review: 'inexistent' }, all), { to: '2026-03-31' });
  assert.deepEqual(validFilters({ from: '2026-05-01', to: '2026-03-01' }, all), {});
});

test('CSV preserves delimiters and line breaks and escapes formula-like content', () => {
  assert.equal(csv([['a,b', 'a"b', 'a\nb'], [' =2+2', '\ttext', 'plain']]),
    '"a,b","a""b","a\nb"\r\n"\' =2+2","\'\ttext","plain"');
});
