import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askCase, getEvidence, listEvidence } from '../src/api.ts';
import { isLanguage, translator } from '../src/i18n/messages.ts';
import { href, parseHash, sourceHref } from '../src/shell/routes.ts';
import { readSidebar, saveSidebar } from '../src/shell/preferences.ts';
import { voiceCommand } from '../src/shell/voiceCommands.ts';

test('supported languages translate known messages and fall back per missing key', () => {
  for (const language of ['hi', 'ta', 'te', 'kn', 'ml', 'bn', 'mr']) {
    assert.equal(isLanguage(language), true);
    assert.notEqual(translator(language)('cases'), translator('en')('cases'));
    assert.notEqual(translator(language)('matches'), translator('en')('matches'));
    assert.equal(translator(language)('invalid_citation'), translator('en')('invalid_citation'));
  }
  assert.equal(isLanguage('toString'), false);
});

test('hash routes round trip case and citation IDs and reject invalid routes', () => {
  assert.deepEqual(parseHash('#/'), { page: 'home' });
  assert.deepEqual(parseHash('#/assistant'), { page: 'assistant' });
  assert.deepEqual(parseHash(href('matches', 'abc / 1')), { page: 'matches', caseId: 'abc / 1' });
  assert.deepEqual(parseHash(href('graph', 'abc / 1')), { page: 'graph', caseId: 'abc / 1' });
  assert.deepEqual(parseHash(sourceHref('case', 'x/y', 'obs&1')), {
    page: 'evidence', caseId: 'case', evidenceId: 'x/y', observationId: 'obs&1',
  });
  for (const hash of ['#/cases/%FF/graph', '#/cases/id/elsewhere', '#/cases/id/graph/extra']) {
    assert.deepEqual(parseHash(hash), { page: 'home' });
  }
});

test('standalone hashes round trip without a case and reject extra segments', () => {
  for (const page of ['welcome', 'signin', 'signup']) {
    assert.equal(href(page), `#/${page}`);
    assert.deepEqual(parseHash(href(page)), { page });
    assert.deepEqual(parseHash(`${href(page)}/extra`), { page: 'home' });
  }
});

test('voice commands match complete normalized English phrases', () => {
  assert.equal(voiceCommand(' OPEN  GRAPH. '), 'graph');
  assert.equal(voiceCommand('open timeline'), 'timeline');
  assert.equal(voiceCommand('show claims?'), 'claims');
  assert.equal(voiceCommand('can you open graph'), undefined);
});

test('sidebar persistence handles missing, invalid and inaccessible storage', () => {
  let saved;
  const storage = { getItem: () => saved ?? null, setItem: (_key, value) => { saved = value; } };
  assert.equal(readSidebar(storage), false);
  saveSidebar(true, storage);
  assert.equal(readSidebar(storage), true);
  saveSidebar(false, storage);
  assert.equal(readSidebar(storage), false);
  saved = 'anything';
  assert.equal(readSidebar(storage), false);
  const blocked = { getItem() { throw new Error(); }, setItem() { throw new Error(); } };
  assert.equal(readSidebar(blocked), false);
  assert.doesNotThrow(() => saveSidebar(true, blocked));
});

test('assistant and citation requests stay scoped to the selected case', async (t) => {
  const reply = {
    mode: 'deterministic', answer: null, fallback_reason: 'no_provider',
    citations: [{ evidence_id: 'source/id', observation_id: 'obs', locator: 'row:2' }],
  };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json(reply));
  const token = '0'.repeat(64);
  const signal = new AbortController().signal;
  assert.deepEqual(await askCase(token, 'case/id', 'Synthetic receipt?', signal), reply);
  await listEvidence(token, 'case/id', signal);
  await getEvidence(token, 'case/id', reply.citations[0].evidence_id, signal);
  const [[ask, options], [list, listOptions], [source, sourceOptions]] = fetch.mock.calls.map((call) => call.arguments);
  assert.equal(ask, '/api/v1/cases/case%2Fid/ask');
  assert.equal(options.method, 'POST');
  assert.deepEqual(JSON.parse(options.body), { question: 'Synthetic receipt?' });
  assert.equal(options.headers.get('Authorization'), `Bearer ${token}`);
  assert.equal(list, '/api/v1/cases/case%2Fid/evidence');
  assert.equal(source, '/api/v1/cases/case%2Fid/evidence/source%2Fid');
  assert.equal(listOptions.method, 'GET');
  assert.equal(sourceOptions.method, 'GET');
});
