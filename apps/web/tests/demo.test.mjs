import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attachTransaction, getDemoSession, uploadEvidence } from '../src/api.ts';
import { caseSteps, demoOcrFile, demoSteps, makeScenario, scenarios } from '../src/demo/data.ts';
import { inflateSync } from 'node:zlib';
import { tourStops } from '../src/demo/tour.ts';
import { href, parseHash } from '../src/shell/routes.ts';

test('each fictional case has matching receipt bytes and source-backed canonical amounts', () => {
  assert.equal(new Set(scenarios.map(({ title }) => title)).size, 3);
  for (const scenario of scenarios) {
    const data = makeScenario(scenario);
    assert.deepEqual(data, makeScenario(scenario));
    assert.ok(data.files.length >= 4 && data.files.length <= 8);
    assert.equal(new Set(data.files.map(({ filename }) => filename)).size, data.files.length);
    assert.equal(data.files[0].content, data.files[1].content);
    assert.match(data.files[0].content, /2026-03-01 10:15:00,/);
    assert.match(data.files[2].content, /\+05:30,/);
    assert.match(data.files[3].content, /\+91 9000000\d{3}/);
    const json = JSON.parse(data.files[4].content);
    assert.match(json.email, /@[^@]+\.example\.test$/);
    assert.match(json.ip, /^(203\.0\.113|198\.51\.100)\.\d+$/);
    assert.equal(json.reference, data.reference);
    for (const { content } of data.files) {
      assert.ok((typeof content === 'string' ? content : new TextDecoder().decode(content)).includes(data.reference));
    }
    const [log, confirmation] = data.files.slice(5, 7).map(({ content }) => content.split('\n'));
    assert.equal(log[1], confirmation[1]);
    assert.equal(log[2].split(':')[1].trim().toUpperCase(), confirmation[2].split(':')[1].trim());
    assert.equal(log[3].toLowerCase(), confirmation[3]);
    assert.equal(log[4], 'INR 75000.00');
    assert.equal(confirmation[4], 'Rs. 75,000');
    assert.equal(log[5], '+91 ' + confirmation[5]);
    const pdf = data.files.find(({ filename }) => filename.endsWith('.pdf'));
    if (scenario === scenarios[0]) {
      assert.ok(pdf.content instanceof Uint8Array && pdf.content.length < 1024);
      const text = new TextDecoder().decode(pdf.content);
      assert.match(text, /^%PDF-1\.4/);
      assert.ok(text.includes(log[1]));
      const xref = Number(/startxref\n(\d+)/.exec(text)[1]);
      assert.equal(text.slice(xref, xref + 4), 'xref');
    } else {
      assert.equal(pdf, undefined);
    }
    assert.ok(data.ledger.length >= 5 && data.ledger.length <= 8);
    assert.equal(new Set(data.ledger.map(({ ref }) => ref)).size, data.ledger.length);
    const bankRows = data.files[2].content.split('\n').slice(1);
    data.ledger.forEach(({ ref, amount, direction }, index) => {
      assert.ok(Number.isSafeInteger(amount) && amount > 0);
      assert.ok(bankRows[index].includes(`,${amount / 100},${direction},${ref},`));
    });
  }
});

test('the run orders case stages after access and the tour covers every requested page', () => {
  assert.equal(demoSteps[0].id, 'access');
  assert.equal(new Set(demoSteps.map(({ id }) => id)).size, demoSteps.length);
  for (const { code } of scenarios) {
    assert.deepEqual(demoSteps.filter(({ id }) => id.startsWith(`${code}/`)).map(({ id }) => id.split('/')[1]),
      ['create', 'evidence', ...(code === scenarios[0].code ? ['ocr'] : []),
        'claims', 'ledger', 'recovery', 'tasks', 'requests', 'verify']);
  }
  assert.equal(demoSteps.length, 2 + caseSteps.length * scenarios.length);
  assert.ok(tourStops.length >= 12 && tourStops.length <= 15);
  assert.deepEqual(tourStops.flatMap(({ pages }) => pages).sort(),
    ['home', 'evidence', 'graph', 'timeline', 'findings', 'claims', 'ledger', 'recovery', 'gaps', 'authenticity',
      'what-if', 'audit', 'manifest', 'tasks', 'requests', 'handover', 'assistant', 'playbooks'].sort());
  for (const page of tourStops.flatMap(({ pages }) => pages)) {
    assert.equal(parseHash(href(page, 'demo/case')).page, page);
  }
  assert.deepEqual(parseHash(href('home', 'demo/case')), { page: 'home', caseId: 'demo/case' });
});

test('the synthetic PNG contains complete compressed image data', () => {
  const { filename, mediaType, content } = demoOcrFile();
  assert.equal(filename, 'transfer-reference.png');
  assert.equal(mediaType, 'image/png');
  assert.ok(content.length < 2048);
  assert.deepEqual([...content.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const bytes = Buffer.from(content);
  const chunks = [];
  let offset = 8;
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    if (kind === 'IDAT') chunks.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  assert.equal(offset, bytes.length);
  const [width, height] = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  assert.equal(inflateSync(Buffer.concat(chunks)).length, height * (1 + 4 * width));
});

test('demo session fetch is unauthenticated, bypasses caches and preserves the off status', async (t) => {
  const session = { investigator_token: 'a'.repeat(64) };
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 404 }));
  fetch.mock.mockImplementationOnce(async () => Response.json(session));
  const signal = new AbortController().signal;
  assert.deepEqual(await getDemoSession(signal), session);
  assert.deepEqual(fetch.mock.calls[0].arguments, [
    '/api/v1/demo/session', { signal, cache: 'no-store', redirect: 'error', credentials: 'omit' },
  ]);
  await assert.rejects(getDemoSession(signal), { status: 404 });
});

test('demo uploads use raw evidence while transaction writes use integer minor units', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ id: 'demo', amount_minor: 7500000 }));
  const token = 'a'.repeat(64);
  const signal = new AbortController().signal;
  const data = makeScenario(scenarios[0]);
  const file = { ...data.files[0], filename: 'receipt copy.csv' };
  await uploadEvidence(token, 'case/id', file, 'demo-receipt-copy', signal);
  const result = await attachTransaction(token, 'case/id', {
    provider: 'Synthetic Pay', provider_reference: data.reference, currency: 'INR',
    amount_minor: data.ledger[0].amount, direction: 'debit', observation_id: 'synthetic-row',
  }, signal);
  const [[uploadPath, upload], [ledgerPath, ledger]] = fetch.mock.calls.map(({ arguments: args }) => args);
  assert.equal(uploadPath, '/api/v1/cases/case%2Fid/evidence?filename=receipt+copy.csv');
  assert.equal(upload.method, 'POST');
  assert.equal(upload.headers.get('Content-Type'), 'text/csv');
  assert.equal(upload.headers.get('Idempotency-Key'), 'demo-receipt-copy');
  assert.equal(upload.body, file.content);
  assert.equal(ledgerPath, '/api/v1/cases/case%2Fid/transactions');
  assert.equal(JSON.parse(ledger.body).amount_minor, 7500000);
  assert.equal(result.amount_minor, 7500000n);

  const pdf = data.files.find(({ filename }) => filename.endsWith('.pdf'));
  await uploadEvidence(token, 'case/id', { ...pdf, content: new Blob([pdf.content]) }, 'demo-pdf', signal);
  const [, pdfUpload] = fetch.mock.calls[2].arguments;
  assert.equal(pdfUpload.headers.get('Content-Type'), 'application/pdf');
  assert.deepEqual(new Uint8Array(await pdfUpload.body.arrayBuffer()), pdf.content);
});
