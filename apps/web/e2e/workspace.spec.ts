import { randomUUID } from 'node:crypto';
import { expect } from '@playwright/test';
import {
  browserTest as test, connect, enterToken, hasInvestigatorToken, investigatorToken, missingInvestigatorToken, seedCase,
} from './support';

test.skip(!hasInvestigatorToken, missingInvestigatorToken);

test('possible matches link a normalized lead to both evidence sources', async ({ page, request }) => {
  const cases = 'http://127.0.0.1:3000/api/v1/cases';
  const headers = { Authorization: `Bearer ${investigatorToken}` };
  const created = await request.post(cases, {
    headers, data: { title: `Synthetic matches ${randomUUID()}`, purpose: 'Review possible matches' },
  });
  expect(created.status()).toBe(201);
  const { id } = await created.json() as { id: string };
  const sources = new Map<string, string>();
  for (const [filename, email] of [['transfer.txt', 'ALICE@example.test'], ['confirmation.txt', 'alice@example.test']]) {
    const upload = await request.post(`${cases}/${id}/evidence`, {
      headers: { ...headers, 'Content-Type': 'text/plain' },
      params: { filename }, data: `demo-payee@oksynthetic\n${email}`,
    });
    expect(upload.status()).toBe(201);
    sources.set(filename, (await upload.json() as { id: string }).id);
  }

  await connect(page, investigatorToken, `#/cases/${id}/matches`);
  const leads = page.getByRole('list', { name: 'Possible matches', exact: true });
  const normalized = leads.locator(':scope > li').filter({ hasText: 'ALICE@example.test' });
  await expect(normalized.getByText('Normalized', { exact: true })).toBeVisible();
  for (const [filename, evidenceId] of sources) {
    await expect(normalized.getByRole('link', { name: `${filename} · line:2` }))
      .toHaveAttribute('href', new RegExp(`^#/cases/${id}/evidence/${evidenceId}\\?observation=.+$`));
  }
  const upi = leads.locator(':scope > li').filter({ hasText: 'demo-payee@oksynthetic' });
  await expect(upi.getByText('Exact', { exact: true })).toBeVisible();
});

test('investigator reviews a source-linked synthetic case', async ({ page, request }) => {
  test.setTimeout(60_000);
  const seeded = await seedCase(request);
  await connect(page, investigatorToken, '#/cases');
  await page.getByRole('button', { name: new RegExp(seeded.title) }).click();
  await expect(page.getByRole('heading', { name: seeded.title, exact: true })).toBeVisible();

  const nav = page.getByRole('navigation');
  const visit = (name: string) => nav.getByRole('link', { name, exact: true }).click();
  const main = page.getByRole('main');

  await visit('Graph');
  await expect(main.getByText('shared lead - not proof of same person', { exact: true }).first()).toBeVisible();

  await visit('Timeline');
  await expect(main.getByText('offset unknown', { exact: true }).first()).toBeVisible();
  const bankEvent = main.getByRole('listitem').filter({ hasText: seeded.bankId })
    .filter({ hasText: '2026-03-01T10:15:04+05:30' });
  await expect(bankEvent.getByText(/^1 Mar 2026, 4:45\s*am$/i)).toBeVisible();
  await expect(bankEvent.getByText('UTC', { exact: true })).toBeVisible();

  await visit('Findings');
  await expect(main.getByText('shared-identifier', { exact: true }).first()).toBeVisible();

  await visit('Gaps');
  await expect(main.getByRole('heading', { name: /^transaction-copies-only\b/ })).toBeVisible();
  const independence = main.getByRole('region', { name: 'Evidence independence', exact: true });
  const copies = independence.getByRole('listitem').filter({ hasText: 'Copies (2)' });
  await expect(copies.getByRole('link', { name: 'receipt.csv', exact: true })).toBeVisible();
  await expect(copies.getByRole('link', { name: 'receipt-copy.csv', exact: true })).toBeVisible();
  await expect(copies).not.toContainText(/\bindependent\b/i);

  await visit('Search');
  const phoneDigits = '90000';
  const search = main.getByRole('search', { name: 'Search evidence', exact: true });
  await search.getByRole('searchbox', { name: 'Search evidence', exact: true }).fill(phoneDigits);
  await search.getByRole('button', { name: 'Search', exact: true }).click();
  const hits = main.getByRole('list', { name: 'Search', exact: true });
  await expect(hits.locator('mark').filter({ hasText: phoneDigits }).first()).toBeVisible();

  await visit('Ledger');
  await expect(main.getByText(/Duplicate receipt merged/)).toBeVisible();

  await visit('Manifest');
  await expect(main.getByText('All originals verified', { exact: true })).toBeVisible();

  await visit('What-if');
  await expect(main.getByText('Hypothetical: nothing was changed and no finding was altered.', { exact: true })).toBeVisible();
  await main.getByRole('checkbox', { name: 'receipt-copy.csv', exact: true }).check();
  await main.getByRole('button', { name: 'Run scenario', exact: true }).click();
  await expect(main.getByRole('heading', { name: 'Scenario results', exact: true })).toBeVisible();
  const ledgerDiff = main.getByRole('table', { name: 'Ledger', exact: true })
    .getByRole('row').filter({ hasText: 'Would have fewer sources' });
  await expect(ledgerDiff.getByRole('cell', { name: '2', exact: true })).toBeVisible();
  await expect(ledgerDiff.getByRole('cell', { name: '1', exact: true })).toBeVisible();

  await visit('Ask assistant');
  await main.getByLabel('Question', { exact: true }).fill(phoneDigits);
  await main.getByRole('button', { name: 'Send question', exact: true }).click();
  const reply = main.getByRole('log', { name: 'Ask assistant', exact: true });
  await expect(reply.getByText('Search results only', { exact: true })).toBeVisible();
  await expect(reply.getByText('No AI provider is configured.', { exact: true })).toBeVisible();
  await expect(reply.getByRole('heading', { name: 'Citations', exact: true })).toBeVisible();
  await expect(reply.getByRole('link', { name: /^Evidence .* · (row|line):\d+$/ }).first()).toBeVisible();

  await visit('Handover');
  await expect(main.getByRole('article').getByRole('heading', { name: seeded.title, exact: true })).toBeVisible();

  await nav.getByRole('button', { name: 'Collapse navigation', exact: true }).click();
  await page.reload();
  await expect(nav.getByRole('button', { name: 'Expand navigation', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await enterToken(page, investigatorToken);
  await expect(main.getByRole('article').getByRole('heading', { name: seeded.title, exact: true })).toBeVisible();

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette', exact: true });
  const command = palette.getByLabel('Search commands', { exact: true });
  await command.fill('Graph');
  await command.press('Enter');
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(`/#/cases/${seeded.id}/graph`);
  await expect(main.getByText('shared lead - not proof of same person', { exact: true }).first()).toBeVisible();

  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('hi');
  await expect(nav.getByRole('link', { name: 'ग्राफ़', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi-IN');
});

test('case dashboard filters records from a money segment and clears the view', async ({ page, request }) => {
  const seeded = await seedCase(request);
  await connect(page, investigatorToken, '#/cases');
  await page.getByRole('button', { name: new RegExp(seeded.title) }).click();
  await page.getByRole('navigation').getByRole('link', { name: 'Dashboard', exact: true }).click();

  const money = page.getByRole('region', { name: 'Money breakdown', exact: true });
  const details = page.getByRole('table', { name: 'Filtered records', exact: true });
  await expect(money.getByText('Outstanding', { exact: true })).toBeVisible();
  await expect(details.getByRole('link', { name: 'bank-statement.csv', exact: true }).first()).toBeVisible();
  const initialCount = await details.getByRole('row').count();

  await money.locator('svg').getByRole('button', { name: /INR · Loss ·/ }).click();
  await expect(page.getByRole('button', { name: 'Remove filter Loss · INR', exact: true })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Underlying records' })).toContainText('UPI-DEMO-0001');
  await expect(page).toHaveURL(/#\/\?f=/);
  await expect(details.getByRole('link', { name: 'bank-statement.csv', exact: true })).toHaveCount(0);
  await expect(details.getByRole('link', { name: 'UPI-DEMO-0001', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Clear all', exact: true }).first().click();
  await expect(page.getByRole('button', { name: 'Remove filter Loss · INR', exact: true })).toHaveCount(0);
  await expect(details.getByRole('row')).toHaveCount(initialCount);
  await expect(page).toHaveURL(/#\/$/);
});
