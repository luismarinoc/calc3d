import { signedInTest as test, expect } from './supabase-fixture.mjs';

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

test('discount and surcharge keep their own paired rows below production in default and custom modes on wide layouts', async ({ page }, info) => {
  test.skip(!['chromium-desktop', 'webkit-ipad-landscape'].includes(info.project.name));
  await page.goto('/');
  // Measure only after authenticated catalog and account navigation have mounted.
  await expect(page.locator('#spoolId option')).toHaveCount(1);
  await expect(page.locator('.account-nav')).toBeVisible();
  const box = async selector => page.locator(selector).boundingBox();
  for (const mode of ['default', 'custom']) {
    if (mode === 'custom') await page.locator('#multiplierPreset').selectOption('custom');
    const [preset, custom, printer, unforeseen, type, value, extras, surcharge, surchargeValue] = await Promise.all([
      '#multiplierPreset', '#customMultiplier', '#printerProfile', '#errorPercent',
      '#discountType', '#discountValue', '#extraProductionCost', '#surchargeType', '#surchargeValue',
    ].map(box));
    // Imprevistos and Otros costos belong to Producción; the adjustments belong to
    // Precio de venta. Stacked sections put each one strictly below, not beside.
    expect(unforeseen.y + unforeseen.height, `${mode} Imprevistos above discount`).toBeLessThanOrEqual(type.y);
    expect(extras.y + extras.height, `${mode} Otros costos above Recargo`).toBeLessThanOrEqual(surcharge.y);
    expect(Math.abs(type.y - value.y), `${mode} discount paired row`).toBeLessThanOrEqual(1);
    expect(Math.abs(type.height - value.height), `${mode} discount paired heights`).toBeLessThanOrEqual(1);
    expect(Math.abs(type.width - value.width), `${mode} discount paired widths`).toBeLessThanOrEqual(1);
    expect(Math.abs(surcharge.y - surchargeValue.y), `${mode} surcharge paired row`).toBeLessThanOrEqual(1);
    expect(Math.abs(surcharge.width - surchargeValue.width), `${mode} surcharge paired widths`).toBeLessThanOrEqual(1);
    for (const control of [type, value, surcharge, surchargeValue]) expect(control.height).toBeGreaterThanOrEqual(44);
    expect(value.x).toBeGreaterThan(type.x + type.width);
    expect(surchargeValue.x).toBeGreaterThan(surcharge.x + surcharge.width);
    expect(type.y).toBeGreaterThan(printer.y + printer.height);
    expect(surcharge.y).toBeGreaterThan(type.y + type.height);
    if (mode === 'custom') {
      expect(custom.y).toBeGreaterThanOrEqual(preset.y + preset.height);
      expect(custom.y).toBeLessThan(type.y);
      expect(custom.y + custom.height).toBeLessThanOrEqual(type.y);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (info.project.name === 'chromium-desktop') {
      await summaryStaysVisible(page);
      await page.screenshot({ path: info.outputPath(`discount-${mode}-desktop.png`) });
    }
  }
});

test('discount and surcharge each align their own type and value in one row', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.locator('#spoolId option')).toHaveCount(1);
  await expect(page.locator('.account-nav')).toBeVisible();
  // The chain starts at the discount row itself. Seeding it from `#multiplierPreset`
  // made the first iteration assert "discount strictly below the multiplier", which was
  // the retired one-block-per-row layout: the multiplier is narrow now and the discount
  // pair rides its row, a positive requirement `shared-rows.pw.mjs` pins at 1280 and
  // 1440. What this test promises -- each pair below the previous one -- is unchanged.
  let previousBottom = null;
  for (const prefix of ['discount', 'surcharge']) {
    const type = page.locator(`#${prefix}Type`);
    const value = page.locator(`#${prefix}Value`);
    await expect(type).toBeVisible();
    await expect(value).toBeVisible();
    const left = await type.boundingBox();
    const right = await value.boundingBox();
    expect(Math.abs(left.y - right.y), `${prefix} paired row`).toBeLessThanOrEqual(1);
    expect(right.x).toBeGreaterThan(left.x + left.width);
    if (previousBottom !== null) expect(left.y).toBeGreaterThan(previousBottom);
    expect(left.height).toBeGreaterThanOrEqual(44);
    expect(right.height).toBeGreaterThanOrEqual(44);
    previousBottom = right.y + right.height;
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (info.project.name === 'chromium-desktop') {
    await summaryStaysVisible(page);
    await page.screenshot({ path: info.outputPath('aligned.png') });
  }
});
