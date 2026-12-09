import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

export const investigatorToken = process.env.E2E_INVESTIGATOR_TOKEN ?? '';
export const reviewerToken = process.env.E2E_REVIEWER_TOKEN ?? '';
export const victimToken = process.env.E2E_VICTIM_TOKEN ?? '';
export const hasStaffTokens = Boolean(investigatorToken && reviewerToken);
export const missingStaffTokens = 'Set E2E_INVESTIGATOR_TOKEN and E2E_REVIEWER_TOKEN to run browser tests.';
export const proposition = 'The receipt records a payment of INR 75000.';

export async function seedCase(request: APIRequestContext) {
  const cases = 'http://127.0.0.1:3000/api/v1/cases';
  const headers = { Authorization: `Bearer ${investigatorToken}` };
  const title = `Synthetic duplicate receipt ${randomUUID()}`;
  const created = await request.post(cases, {
    headers, data: { title, purpose: 'Synthetic browser evidence workflow' },
  });
  expect(created.status(), 'Create the synthetic case').toBe(201);
  const { id } = await created.json() as { id: string };
  const path = `${cases}/${id}`;

  const receiptObservations: string[] = [];
  let bankId = '';
  for (const filename of ['receipt.csv', 'receipt-copy.csv', 'bank-statement.csv', 'chat-notes.txt']) {
    const data = await readFile(new URL(`../../../fixtures/synthetic/${filename}`, import.meta.url));
    const uploaded = await request.post(`${path}/evidence`, {
      params: { filename }, data,
      headers: { ...headers, 'Content-Type': filename.endsWith('.csv') ? 'text/csv' : 'text/plain' },
    });
    expect(uploaded.status(), `Upload ${filename}`).toBe(201);
    const { id: evidenceId } = await uploaded.json() as { id: string };
    // The ingest response omits observations; they come from the detail route.
    const detail = await request.get(`${path}/evidence/${evidenceId}`, { headers });
    expect(detail.status(), `Read ${filename}`).toBe(200);
    const evidence = await detail.json() as { id: string; observations: { id: string; locator: string }[] };
    if (filename === 'bank-statement.csv') bankId = evidence.id;
    if (filename.startsWith('receipt')) {
      const row = evidence.observations.find(({ locator }) => locator === 'row:2');
      if (!row) throw new Error(`Missing payment observation in ${filename}`);
      receiptObservations.push(row.id);
    }
  }

  for (const [index, observation_id] of receiptObservations.entries()) {
    const response = await request.post(`${path}/transactions`, {
      headers, data: {
        provider: 'Synthetic Pay', provider_reference: 'UPI-DEMO-0001',
        amount_minor: 7_500_000, currency: 'INR', direction: 'debit', observation_id,
      },
    });
    expect(response.status(), 'Record the receipt and attach its duplicate source').toBe(index === 0 ? 201 : 200);
  }
  const claim = await request.post(`${path}/claims`, {
    headers, data: {
      proposition, kind: 'observation', sources: [{ observation_id: receiptObservations[0], role: 'supports' }],
    },
  });
  expect(claim.status(), 'Create the source-linked claim').toBe(201);
  return { id, title, bankId };
}

export async function connect(page: Page, token: string, hash = '#/cases') {
  await page.goto(`/${hash}`);
  await enterToken(page, token);
}

export async function enterToken(page: Page, token: string) {
  await page.getByLabel('Demo bearer token', { exact: true }).fill(token);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
}

export const browserTest = test.extend<{ browserErrors: void; identityProbeStatus: '401' | '403' | null }>({
  identityProbeStatus: ['403', { option: true }],
  browserErrors: [async ({ page, identityProbeStatus }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      const url = message.location().url;
      const status = /^Failed to load resource: the server responded with a status of (\d{3})\b/.exec(message.text())?.[1];
      // Chromium reports the staff identity probe and the deliberate invalid-token probe as errors.
      if (url === 'http://127.0.0.1:5173/api/v1/victim/complaints' && status === identityProbeStatus) return;
      errors.push(`${url} ${message.text()}`);
    });
    await use();
    expect(errors).toEqual([]);
  }, { auto: true }],
});
