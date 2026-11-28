import { signedInTest as test, expect, remoteQuotes, setQuoteProfilePrice } from './supabase-fixture.mjs';
import { setPrinterCosts } from './printer-fixtures.mjs';

// S5: every cost carries its share of the total, as a bar AND as a readable percentage, so
// the weight of each block is never conveyed by width alone. Totals and the reference
// shipping row are not costs and carry no share.
const row = (page, label) => page.locator('#result-content .result-row').filter({ has: page.getByText(label, { exact: true }) });
const share = (page, label) => row(page, label).locator('.share');

async function ready(page) {
  await expect(page.locator('#spool-info')).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}

/** A deliberately round quotation: material 2000, packaging 800, nothing else. */
async function roundQuote(page) {
  await setQuoteProfilePrice(page, 20000);
  await setPrinterCosts(page, { watts: 0, electricityPricePerKwh: 0, replacementCost: 0, replacementLifetimeHours: 1 });
  await page.goto('/');
  await ready(page);
  await page.locator('#grams').fill('100');
  await page.locator('#hours').fill('0');
  await page.locator('#minutes').fill('0');
  await page.locator('#errorPercent').fill('0');
  await page.locator('#packagingCost').fill('800');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$2.800');
}

test('each cost states its share of the total as a percentage and a bar', async ({ page }) => {
  await roundQuote(page);
  // 2000 of 2800 is 71%; 800 of 2800 is 29%.
  await expect(share(page, 'Material')).toHaveText('71%');
  await expect(share(page, 'Empaque')).toHaveText('29%');

  // The bar is driven by the same number, never by colour alone.
  const width = await row(page, 'Material').evaluate((line) => getComputedStyle(line).getPropertyValue('--share').trim());
  expect(width).toBe('71');

  // The shares of the listed costs account for the whole total.
  const shares = await page.locator('#result-content .result-row .share').evaluateAll(
    (nodes) => nodes.map((node) => Number(node.textContent.replace('%', ''))));
  expect(shares.reduce((sum, value) => sum + value, 0)).toBe(100);
});

test('totals, price rows and reference shipping carry no share', async ({ page }) => {
  await roundQuote(page);
  await page.locator('#shippingCost').fill('4500');
  await expect(row(page, 'Envío (solo referencia)').locator('strong')).toHaveText('$4.500');
  for (const label of ['Costo total', 'Precio base', 'Precio final estimado', 'Ganancia estimada',
    'Envío (solo referencia)']) {
    await expect(share(page, label), label).toHaveCount(0);
  }
  expect(await remoteQuotes(page)).toEqual([]);
});

test('a cost that rounds to nothing still reports an honest zero share', async ({ page }) => {
  await roundQuote(page);
  // Extras is listed even at zero; it must read 0%, never an empty or invented share.
  await expect(share(page, 'Otros costos')).toHaveText('0%');
});
