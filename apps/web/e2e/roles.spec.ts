import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { expect } from '@playwright/test';
import { href } from '../src/shell/routes';
import {
  browserTest as test, connect, enterToken, hasStaffTokens, investigatorToken, missingStaffTokens,
  proposition, reviewerToken, seedCase, victimToken,
} from './support';

test.skip(!hasStaffTokens, missingStaffTokens);

test('reviewer sees approval controls and investigator does not', async ({ page, request }) => {
  const seeded = await seedCase(request);
  // Case creation assigns only the creator. The demo has no membership endpoint.
  const db = new DatabaseSync(fileURLToPath(new URL('../../../data/forensiciq.sqlite', import.meta.url)), {
    timeout: 5_000,
  });
  try {
    db.prepare(`INSERT INTO case_members (organization_id, case_id, actor_id)
      SELECT organization_id, id, 'demo-reviewer' FROM cases WHERE id = ?`).run(seeded.id);
  } finally {
    db.close();
  }

  const claims = href('claims', seeded.id);
  const role = page.getByLabel('Demo token role', { exact: true });
  const approve = page.getByRole('button', { name: 'Approve', exact: true });
  const heading = page.getByRole('heading', { name: proposition, exact: true });

  await connect(page, reviewerToken, claims);
  await expect(heading).toBeVisible();
  await role.selectOption('reviewer');
  await expect(approve).toBeVisible();

  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await enterToken(page, investigatorToken);
  await expect(heading).toBeVisible();
  await role.selectOption('investigator');
  await expect(approve).toHaveCount(0);
});

test.describe('invalid credentials', () => {
  test.use({ identityProbeStatus: '401' });

  test('render a safe connection error', async ({ page }) => {
    const invalid = randomBytes(32).toString('hex');
    await connect(page, invalid);
    await expect(page.getByRole('alert')).toHaveText('Unauthorized. Check the demo token and connect again.');
    await expect(page.locator('body')).not.toContainText(invalid);
    await expect(page.getByLabel('Demo bearer token', { exact: true })).toHaveCount(0);
  });
});

test.describe('victim portal', () => {
  test.use({ identityProbeStatus: null });

  test('submits a complaint and staff routes return to the portal', async ({ page, request }) => {
    test.skip(!victimToken, 'Set E2E_VICTIM_TOKEN to run the victim portal test.');
    const seeded = await seedCase(request);
    const summary = `Synthetic complaint about a fictional payment ${randomUUID()}.`;
    const reference = 'SYNTHETIC-REFERENCE';
    await connect(page, victimToken, href('victimNew'));
    const notice = page.getByRole('complementary', { name: 'Official reporting guidance', exact: true });
    await expect(notice.getByRole('link', { name: '1930', exact: true })).toHaveAttribute('href', 'tel:1930');
    await expect(notice.getByRole('link', { name: 'cybercrime.gov.in', exact: true }))
      .toHaveAttribute('href', 'https://cybercrime.gov.in/');

    const main = page.getByRole('main');
    const next = main.getByRole('button', { name: 'Continue', exact: true });
    // The label wraps the select, so its accessible name also carries the selected option text.
    await main.getByLabel(/^Language/).selectOption({ label: 'English' });
    await next.click();
    await main.getByLabel('What happened?', { exact: true }).fill(summary);
    await next.click();
    await main.getByRole('checkbox', { name: 'I am not sure', exact: true }).check();
    await next.click();
    await main.getByLabel('Amount (optional)', { exact: true }).fill('75000');
    await main.getByLabel('Currency code (optional)', { exact: true }).fill('INR');
    await next.click();
    await main.getByLabel('External reference (optional)', { exact: true }).fill(reference);
    await main.getByRole('button', { name: 'Submit complaint to ForensicIQ', exact: true }).click();
    await expect(page).toHaveURL(/#\/victim\/complaints\/[^/]+$/);
    await page.getByRole('navigation').getByRole('link', { name: 'My complaints', exact: true }).click();
    const complaint = main.getByRole('link').filter({ hasText: summary });
    await expect(complaint.getByText(/^Submitted · /)).toBeVisible();
    await expect(complaint.getByText(`${reference} (unverified, supplied by you)`, { exact: true })).toBeVisible();

    await page.goto(`/${href('claims', seeded.id)}`);
    await expect(page).toHaveURL(`/${href('victimNew')}`);
    await expect(main.getByRole('heading', { name: 'New complaint', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('link', { name: 'Claims', exact: true })).toHaveCount(0);
    await expect(main).not.toContainText(proposition);
    await expect(main).not.toContainText(seeded.title);
  });
});
