import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAudit, runWhatIf } from '../src/api.ts';
import { languages, translator } from '../src/i18n/messages.ts';
import { parseHash, whatIfHref } from '../src/shell/routes.ts';
import { isStaleScenario, summarizeWhatIf, toggleExclusion } from '../src/views/whatIfLogic.ts';

const empty = {
  graph: { nodes_removed: [], nodes_no_longer_shared: [], edges_removed: 0 },
  findings: { added: [], removed: [] },
  gaps: { added: [], removed: [] },
  claims: [],
  transactions: [],
  recovery_unaffected: true,
};

test('summarizes projected changes and recognizes an empty diff', () => {
  const diff = {
    ...empty,
    graph: { nodes_removed: ['evidence:a', 'evidence:b'], nodes_no_longer_shared: ['identifier:c'], edges_removed: 4 },
    findings: { added: [{ rule_id: 'one', subject: 'a' }], removed: [{ rule_id: 'two', subject: 'b' }] },
    gaps: { added: [{ rule_id: 'three', subject: 'c' }], removed: [] },
    claims: [
      { would_lose_support: true, would_have_no_support_left: true },
      { would_lose_support: false, would_have_no_support_left: false },
    ],
    transactions: [{ transaction_id: 'id', source_count_before: 1, source_count_after: 0 }],
  };
  const t = translator('en');
  assert.deepEqual(summarizeWhatIf(empty, t, String), ['These exclusions would leave the comparison unchanged.']);
  assert.deepEqual(summarizeWhatIf(diff, t, String), [
    'The graph would lose nodes (2) and links (4), and some identifiers would stop being shared (1).',
    'The scenario would change findings (2) and gaps (1), and affect support for claims (1) and sources for transactions (1).',
  ]);
  for (const language of Object.keys(languages)) {
    assert.doesNotMatch(summarizeWhatIf(diff, translator(language), String).join(' '), /[{}]/);
  }
});

test('a scenario is stale only when the case has a newer audit sequence', () => {
  assert.equal(isStaleScenario(12, 13), true);
  assert.equal(isStaleScenario(12, 12), false);
  assert.equal(isStaleScenario(12, 11), false);
  assert.equal(isStaleScenario(0, 1), true);
  assert.equal(isStaleScenario(12), false);
});

test('each exclusion list caps at 50 and still allows removing and reselecting', () => {
  for (const kind of ['evidence', 'observation']) {
    const ids = Array.from({ length: 49 }, (_, index) => `${kind}-${index}`);
    const full = toggleExclusion(ids, 'last');
    assert.equal(ids.length, 49);
    assert.equal(full.length, 50);
    assert.equal(toggleExclusion(full, 'extra'), full);
    assert.deepEqual(toggleExclusion(full, 'last'), ids);
    assert.deepEqual(toggleExclusion(toggleExclusion(full, 'last'), 'extra'), [...ids, 'extra']);
  }
});

test('entry links preserve the type of exclusion and encode both IDs', () => {
  assert.deepEqual(parseHash(whatIfHref('case/id', 'evidence', 'file&1')), {
    page: 'what-if', caseId: 'case/id', evidenceId: 'file&1',
  });
  assert.deepEqual(parseHash(whatIfHref('case/id', 'observation', 'row#1')), {
    page: 'what-if', caseId: 'case/id', observationId: 'row#1',
  });
});

test('posts both exclusion arrays and probes audit events after the returned baseline', async (t) => {
  const exclusions = { exclude_evidence_ids: ['a'], exclude_observation_ids: ['b'] };
  const scenario = {
    baseline_version: { last_audit_sequence: 9, claims_version_sum: 2 }, exclusions, diff: empty,
    notice: 'Hypothetical: nothing was changed and no finding was altered.',
  };
  const fetch = t.mock.method(globalThis, 'fetch', async (_path, options) => Response.json(
    options.method === 'POST' ? scenario : { events: [{ sequence: 10 }], next_after: null },
  ));
  const signal = new AbortController().signal;
  const token = '0'.repeat(64);
  const result = await runWhatIf(token, 'case/id', exclusions, signal);
  assert.deepEqual(result, scenario);
  const baseline = result.baseline_version.last_audit_sequence;
  const audit = await getAudit(token, 'case/id', signal, baseline, 1);
  assert.equal(isStaleScenario(baseline, audit.events[0].sequence), true);
  const [[postPath, postOptions], [auditPath, auditOptions]] = fetch.mock.calls.map((call) => call.arguments);
  assert.equal(postPath, '/api/v1/cases/case%2Fid/what-if');
  assert.equal(postOptions.method, 'POST');
  assert.deepEqual(JSON.parse(postOptions.body), exclusions);
  assert.equal(auditPath, '/api/v1/cases/case%2Fid/audit?after=9&limit=1');
  assert.equal(auditOptions.method, 'GET');
});

test('preserves an empty 422 response as a validation error', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 422 }));
  await assert.rejects(
    runWhatIf('0'.repeat(64), 'case/id',
      { exclude_evidence_ids: ['unknown'], exclude_observation_ids: [] }, new AbortController().signal),
    { status: 422 },
  );
});
