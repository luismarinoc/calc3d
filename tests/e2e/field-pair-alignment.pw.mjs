import { signedInTest as test, expect } from './supabase-fixture.mjs';

const pairs = [
  ['discountType', 'discountValue'],
  ['surchargeType', 'surchargeValue'],
];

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

test('locally paired captions and controls align without shifting other groups', async ({ page }, info) => {
  await page.goto('/');
  // The authenticated catalog marks completion of async page initialization before measuring.
  await expect(page.locator('#spoolId option')).toHaveCount(1);
  for (const [first, second] of pairs) {
    const aLabel = await page.locator(`label[for="${first}"]`).boundingBox();
    const bLabel = await page.locator(`label[for="${second}"]`).boundingBox();
    const a = await page.locator(`#${first}`).boundingBox();
    const b = await page.locator(`#${second}`).boundingBox();
    for (const id of [first, second]) {
      const gap = await page.locator(`label[for="${id}"]`).evaluate((label, controlId) => {
        const range = document.createRange();
        range.selectNodeContents(label.firstChild);
        return document.getElementById(controlId).getBoundingClientRect().top - range.getBoundingClientRect().bottom;
      }, id);
      expect(gap, `${id} caption gap`).toBeGreaterThanOrEqual(4);
      expect(gap, `${id} caption gap`).toBeLessThanOrEqual(8);
    }
    expect(Math.abs(aLabel.y + aLabel.height - bLabel.y - bLabel.height), `${first}/${second} aligned label bottoms`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.y - b.y), `${first}/${second} control tops`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.height - b.height), `${first}/${second} control heights`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.width - b.width), `${first}/${second} equal widths`).toBeLessThanOrEqual(1);
    expect(b.x).toBeGreaterThan(a.x + a.width);
    expect(a.height).toBeGreaterThanOrEqual(44);
  }
  const multiplier = page.locator('#multiplierPreset');
  await expect(multiplier).toBeVisible();
  await multiplier.selectOption('custom');
  await expect(page.locator('#customMultiplier')).toBeVisible();
  const custom = await page.locator('#customMultiplier').boundingBox();
  const discount = await page.locator('#discountType').boundingBox();
  expect(discount.y).toBeGreaterThanOrEqual(custom.y + custom.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (info.project.name === 'chromium-desktop') {
    // The form scrolls, so reachability replaces "already on screen": every
    // control must still be fully reachable inside the viewport.
    for (const id of ['extraProductionCost', 'save']) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded();
      await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
    }
    await summaryStaysVisible(page);
    await page.screenshot({ path: info.outputPath('field-pairs.png') });
  }
});
