import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playbooks, searchPlaybooks } from '../src/views/playbookLibrary.ts';

test('playbook search uses case-insensitive terms across titles and steps', () => {
  assert.deepEqual(searchPlaybooks('  UPI  1930 ').map(({ id }) => id), ['online-fraud']);
  assert.deepEqual(searchPlaybooks('sha-256').map(({ id }) => id), ['evidence-hash']);
  assert.deepEqual(searchPlaybooks('section 63').map(({ id }) => id), ['bsa-section-63']);
  assert.deepEqual(searchPlaybooks('UPI SHA-256'), []);
  assert.deepEqual(searchPlaybooks('   '), playbooks);
  assert.equal(new Set(playbooks.map(({ id }) => id)).size, 5);
});
