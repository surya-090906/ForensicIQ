import assert from 'node:assert/strict';
import { test } from 'node:test';
import { languages, translator } from '../src/i18n/messages.ts';
import { evidenceFailure, isOcrEvidence, maxEvidenceBytes, updateUpload, uploadResult, validateEvidenceFile }
  from '../src/views/evidenceLogic.ts';

test('evidence validation selects the media type from the extension and verifies binary signatures', async () => {
  const png = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
  const jpeg = Uint8Array.of(255, 216, 255);
  for (const [name, mediaType, bytes] of [
    ['a.csv', 'text/csv', 'text'], ['a.TXT', 'text/plain', 'text'],
    ['a.tsv', 'text/tab-separated-values', 'text'], ['a.log', 'text/plain', 'text'],
    ['a.md', 'text/markdown', 'text'], ['a.json', 'application/json', '{}'],
    ['a.pdf', 'application/pdf', '%PDF-1.4'], ['a.PNG', 'image/png', png],
    ['a.jpg', 'image/jpeg', jpeg], ['a.JPEG', 'image/jpeg', jpeg],
  ]) {
    assert.deepEqual(await validateEvidenceFile(new File([bytes], name, { type: 'application/octet-stream' })), { mediaType });
  }
  for (const [name, bytes] of [['a.jpg', png], ['a.png', png.slice(0, 7)], ['a.pdf', jpeg]]) {
    assert.deepEqual(await validateEvidenceFile(new File([bytes], name)), { reason: 'uploadSignature' });
  }
  assert.deepEqual(await validateEvidenceFile(new File([png], 'a.gif')), { reason: 'uploadExtensions' });
  assert.deepEqual(await validateEvidenceFile(new File([new Uint8Array(maxEvidenceBytes)], 'a.txt')), { mediaType: 'text/plain' });
  assert.deepEqual(await validateEvidenceFile(new File([new Uint8Array(maxEvidenceBytes + 1)], 'a.txt')), { reason: 'uploadSize' });
});

test('queue updates track files independently, including files with the same name', () => {
  const file = new File(['text'], 'a.txt');
  const queue = [{ id: 'a', file, status: 'pending' }, { id: 'b', file, status: 'pending' }];
  const uploading = updateUpload(queue, 'a', { status: 'uploading' });
  assert.deepEqual(uploading.map(({ status }) => status), ['uploading', 'pending']);
  assert.equal(uploading[1], queue[1]);
  assert.equal(queue[0].status, 'pending');
  const failed = updateUpload(uploading, 'a', uploadResult({ parse_status: 'failed', parse_detail: 'ocr_failed' }));
  const done = updateUpload(failed, 'b', uploadResult({ parse_status: 'parsed' }));
  assert.deepEqual(done, [
    { id: 'a', file, status: 'failed', reason: 'ocrFailed' },
    { id: 'b', file, status: 'parsed' },
  ]);
  assert.deepEqual(uploadResult({ parse_status: 'truncated' }), { status: 'truncated' });
});

test('failure reasons map to readable translations and OCR provenance uses API markers', () => {
  const en = translator('en');
  for (const [reason, message] of [
    ['ocr_unavailable', 'OCR is not available on this server'],
    ['ocr_no_text', 'No readable text found in the image'],
    ['ocr_failed', 'Could not read this image'],
    ['PDF has no extractable text layer', 'This PDF has no text layer; scanned PDFs are not supported yet'],
    ['unrecognized', 'Could not read this file'],
  ]) {
    assert.equal(en(evidenceFailure(reason)), message);
    for (const language of Object.keys(languages)) assert.ok(translator(language)(evidenceFailure(reason)));
  }
  assert.equal(isOcrEvidence({}), false);
  assert.equal(isOcrEvidence({ parse_detail: 'ocr_no_text' }), false);
  assert.equal(isOcrEvidence({ ocr: true }), true);
  assert.equal(isOcrEvidence({ parse_detail: 'machine_read_ocr' }), true);
  assert.equal(isOcrEvidence({ parse_detail: 'machine_read_ocr: truncated' }), true);
  assert.equal(isOcrEvidence({ ocr: false, parse_detail: 'machine_read_ocr' }), false);
});
