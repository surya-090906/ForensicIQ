import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ApiError, correctObservation, getClaims, getRecovery, getTransactions, revalidateClaim, reviewClaim } from '../src/api.ts';

const token = '0'.repeat(64);
const signal = new AbortController().signal;
const root = '/api/v1/cases/case%2Fid';

test('claim reads and review actions use the case scope and accept empty successful responses', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  fetch.mock.mockImplementationOnce(async () => Response.json([]));

  assert.deepEqual(await getClaims(token, 'case/id', signal), []);
  await reviewClaim(token, 'case/id', 'claim/id', 'approve', 'Synthetic evidence checked.', signal);
  await revalidateClaim(token, 'case/id', 'claim/id', 'New revision checked.', signal);

  const [[readPath, read], [reviewPath, review], [revalidatePath, revalidate]] =
    fetch.mock.calls.map((call) => call.arguments);
  assert.equal(readPath, `${root}/claims`);
  assert.equal(read.method, 'GET');
  assert.equal(reviewPath, `${root}/claims/claim%2Fid/review`);
  assert.equal(review.method, 'POST');
  assert.equal(review.headers.get('Authorization'), `Bearer ${token}`);
  assert.deepEqual(JSON.parse(review.body), { decision: 'approve', reason: 'Synthetic evidence checked.' });
  assert.equal(revalidatePath, `${root}/claims/claim%2Fid/revalidate`);
  assert.deepEqual(JSON.parse(revalidate.body), { reason: 'New revision checked.' });
});

test('blocked approval retains all server reasons', async (t) => {
  const blocked = ['stale', 'source_revision_changed', 'missing_support'];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ blocked_by: blocked }, { status: 409 }));
  await assert.rejects(reviewClaim(token, 'case/id', 'claim/id', 'approve', 'Checked.', signal), (error) => {
    assert.ok(error instanceof ApiError);
    assert.equal(error.status, 409);
    assert.deepEqual(error.blockedBy, blocked);
    return true;
  });
});

test('observation correction posts the replacement and returns the revision and stale claim IDs', async (t) => {
  const correction = { content: 'Synthetic replacement', reason: 'Corrected typo.' };
  const result = { observation_id: 'obs/id', revision: 1, stale_claim_ids: ['claim/id'] };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(result, { status: 201 }));
  assert.deepEqual(await correctObservation(token, 'case/id', 'obs/id', correction, signal), result);
  const [path, options] = fetch.mock.calls[0].arguments;
  assert.equal(path, `${root}/observations/obs%2Fid/corrections`);
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), correction);
});

test('ledger and recovery amounts preserve integer precision', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('{"totals_by_currency":{"INR":{"loss_minor":9007199254740993}}}'));
  fetch.mock.mockImplementationOnce(async () => Response.json({
    transactions: [{ amount_minor: 1200, source_count: 2 }],
    open_exceptions: [],
  }));
  const ledger = await getTransactions(token, 'case/id', signal);
  const recovery = await getRecovery(token, 'case/id', signal);
  assert.equal(ledger.transactions[0].amount_minor, 1200n);
  assert.equal(ledger.transactions[0].source_count, 2);
  assert.equal(recovery.totals_by_currency.INR.loss_minor, 9007199254740993n);
  assert.deepEqual(fetch.mock.calls.map((call) => call.arguments[0]), [`${root}/transactions`, `${root}/recovery`]);
});
