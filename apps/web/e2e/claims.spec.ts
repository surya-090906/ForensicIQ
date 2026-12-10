import { randomBytes } from 'node:crypto';
import { expect } from '@playwright/test';
import { href } from '../src/shell/routes';
import {
  browserTest as test, connect, enterToken, hasInvestigatorToken, investigatorToken, missingInvestigatorToken,
  proposition, seedCase,
} from './support';

test.skip(!hasInvestigatorToken, missingInvestigatorToken);

test('the investigator approves, revalidates, and approves a source-linked claim again', async ({ page, request }) => {
  const { id, observationId } = await seedCase(request);
  const route = href('claims', id);
  const claim = page.locator('.finding-card').filter({ has: page.getByRole('heading', { name: proposition, exact: true }) });
  const approve = claim.getByRole('button', { name: 'Approve', exact: true });
  const reason = claim.getByLabel('Review reason (required)', { exact: true });

  await connect(page, investigatorToken, route);
  await expect(page.locator('.connection')).toHaveText('Connected');
  await expect(claim.getByText('Draft', { exact: true })).toBeVisible();
  await expect(claim.getByRole('button', { name: 'Reject', exact: true })).toBeVisible();
  await reason.fill('Checked the original synthetic receipt against the claim.');
  await approve.click();
  await expect(claim.getByText('Approved', { exact: true })).toBeVisible();

  const correction = await request.post(
    'http://127.0.0.1:3000/api/v1/cases/' + id + '/observations/' + observationId + '/corrections',
    {
      headers: { Authorization: 'Bearer ' + investigatorToken },
      data: {
        content: 'The synthetic receipt records INR 75000. The UTC offset is unknown.',
        reason: 'Clarify the synthetic receipt without inferring a UTC offset.',
      },
    },
  );
  expect(correction.ok(), 'Correct the cited observation').toBe(true);

  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await enterToken(page, investigatorToken);
  await expect(claim.getByText('Stale', { exact: true })).toBeVisible();
  await expect(approve).toHaveCount(0);
  await claim.getByLabel('Revalidation reason (required)', { exact: true }).fill('Checked the corrected synthetic receipt.');
  await claim.getByRole('button', { name: 'Revalidate', exact: true }).click();
  await expect(claim.getByText('Draft', { exact: true })).toBeVisible();
  await reason.fill('The corrected receipt still supports the stated amount.');
  await approve.click();
  await expect(claim.getByText('Approved', { exact: true })).toBeVisible();
});

test.describe('invalid credentials', () => {
  test.use({ expectUnauthorized: true });

  test('render a safe connection error', async ({ page }) => {
    const invalid = randomBytes(32).toString('hex');
    await connect(page, invalid);
    await expect(page.getByRole('alert')).toHaveText('Unauthorized. Check the demo token and connect again.');
    await expect(page.locator('body')).not.toContainText(invalid);
    await expect(page.getByLabel('Demo bearer token', { exact: true })).toHaveCount(0);
  });
});
