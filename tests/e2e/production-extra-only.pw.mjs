import { signedInTest as test, expect, remoteQuotes, remoteForPage, seedHistoricalQuote } from './supabase-fixture.mjs';
const row = (page, label) => page.locator('#result-content .result-row').filter({ has: page.getByText(label, { exact: true }) });

// The workbench form is intentionally tall, so the page height is no longer
// budgeted. The requirement it replaces is that the summary panel stays inside
// the viewport at 1280x800 even with the form scrolled to the bottom.
async function summaryStaysVisible(page) {
  const size = page.viewportSize();
  const summary = page.locator('aside.result');
  for (const position of ['top', 'bottom']) {
    const target = await page.evaluate((place) => {
      const top = place === 'bottom' ? document.documentElement.scrollHeight : 0;
      window.scrollTo({ top, behavior: 'instant' });
      return Math.max(0, Math.min(top, document.documentElement.scrollHeight - innerHeight));
    }, position);
    await page.waitForFunction(expected => Math.abs(scrollY - expected) <= 1, target);
    await expect(summary, `summary visible at ${position}`).toBeInViewport({ ratio: 1 });
    await expect(page.locator('#result-content')).toBeVisible();
    await expect(page.locator('#result-content')).toBeInViewport();
    const box = await summary.boundingBox();
    expect(box.x, `summary left at ${position}`).toBeGreaterThanOrEqual(0);
    expect(box.y, `summary top at ${position}`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `summary right at ${position}`).toBeLessThanOrEqual(size.width);
    expect(box.y + box.height, `summary bottom at ${position}`).toBeLessThanOrEqual(size.height);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
  await page.waitForFunction(() => scrollY === 0);
}

test('additional production costs expose only the single CLP amount directly', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.locator('section[aria-labelledby="machine-heading"] > details')).toHaveCount(0);
  await expect(page.locator('#extraProductionCost')).toBeVisible();
  await expect(page.locator('.production-extras input:visible')).toHaveCount(1);
  await expect(page.getByLabel('Otros costos de producción · CLP', { exact: true })).toBeVisible();
  if (info.project.name === 'chromium-desktop') {
    // The form scrolls; the amount stays fully reachable and the summary visible.
    await page.locator('#extraProductionCost').scrollIntoViewIfNeeded();
    await expect(page.locator('#extraProductionCost')).toBeInViewport({ ratio: 1 });
    await summaryStaysVisible(page);
  }
  for (const id of ['maintenancePerHour', 'laborMinutes', 'laborRatePerHour', 'depreciationPerHour']) {
    await expect(page.locator(`#${id}`)).toBeHidden();
  }
  await page.locator('#extraProductionCost').fill('1000');
  await expect(row(page, 'Otros costos')).toContainText('1.000');
  expect(await remoteQuotes(page)).toHaveLength(0);
});

test('historical component costs survive hidden controls and remain unchanged in storage', async ({ page }) => {
  await page.goto('/');
  await seedHistoricalQuote(page, remoteForPage(page), { title: 'Costos históricos', purpose: 'sale', spoolId: 'demo-petg',
    purchasePrice: '10000', netWeightGrams: '1000', grams: '10', hours: '2', minutes: '0', watts: '0', electricityPricePerKwh: '0',
    depreciationPerHour: '10', maintenancePerHour: '20', laborMinutes: '30', laborRatePerHour: '100', extraProductionCost: '5',
    markupPercent: '100', discountType: 'amount', discountValue: '0', surchargeType: 'amount', surchargeValue: '0' });
  const before = await remoteQuotes(page);
  await page.reload();
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#extraProductionCost')).toBeVisible();
  await expect(page.locator('.production-extras input:visible')).toHaveCount(1);
  await expect(row(page, 'Costo total')).toContainText('215');
  await expect(row(page, 'Depreciación')).toContainText('20');
  await expect(row(page, 'Mantención')).toHaveCount(0);
  await expect(row(page, 'Trabajo')).toHaveCount(0);
  await expect(row(page, 'Costos históricos').locator('strong')).toHaveText('$90');
  expect(await remoteQuotes(page)).toEqual(before);
});
