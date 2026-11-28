import { signedInTest as test, expect, remoteQuotes, remoteForPage, seedHistoricalQuote, setQuoteProfilePrice } from './supabase-fixture.mjs';
import { setPrinterCosts } from './printer-fixtures.mjs';

// S3 adds `Envío y empaque`: packaging is an ordinary seller cost that carries the sale
// multiplier, shipping never is. S7 forbids a saved record gaining a cost it was never
// saved with, so the section is hidden in legacy mode and its fields are cleared when a
// historical copy is opened — the same two defects `workmanship-isolation.pw.mjs` pins.
const row = (page, label) => page.locator('#result-content .result-row').filter({ has: page.getByText(label, { exact: true }) });
const shippingInputs = ['packagingCost', 'shippingCost'];

/** Admission resets the draft; never type into the form before the account finished mounting. */
async function ready(page) {
  await expect(page.locator('#spool-info')).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}
// Whole CLP only: `step="1"` is deliberate, because a decimal would store an amount a
// cent away from the displayed one (exact numerics server-side, binary floats here).
async function expectWholeCLP(page) {
  for (const id of shippingInputs) {
    await expect(page.locator(`#${id}`), id).toHaveAttribute('step', '1');
    await expect(page.locator(`#${id}`), id).toHaveAttribute('min', '0');
  }
}
async function expectShippingEmpty(page) {
  for (const id of shippingInputs) await expect(page.locator(`#${id}`), id).toHaveValue('');
  await expect(page.locator('#shippingPayer')).toHaveValue('reference');
}
async function expectShippingHidden(page) {
  await expect(page.locator('#shipping-section')).toBeHidden();
  await expect(page.locator('#shipping-section')).toHaveJSProperty('hidden', true);
  for (const id of [...shippingInputs, 'shippingPayer']) await expect(page.locator(`#${id}`), id).toBeHidden();
  await expect(page.locator('#amount-shipping')).toBeHidden();
  await expect(row(page, 'Empaque')).toHaveCount(0);
  await expect(row(page, 'Envío (solo referencia)')).toHaveCount(0);
  await expect(row(page, 'Envío (lo paga el cliente)')).toHaveCount(0);
  await expect(row(page, 'Total que paga el cliente')).toHaveCount(0);
}
/** The round reference baseline the existing suites pin: $7.725 cost, $15.450 price. */
async function baseline(page) {
  await setPrinterCosts(page, { watts: 130, electricityPricePerKwh: 230, replacementCost: 220000, replacementLifetimeHours: 4320 });
  await setQuoteProfilePrice(page, 22000);
  for (const [id, value] of Object.entries({ grams: '294', hours: '11', minutes: '0', errorPercent: '5' })) {
    await page.locator(`#${id}`).fill(value);
  }
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$7.725');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$15.450');
}
/** The same legacy fixture `obsolete-summary-costs.pw.mjs` pins: $215 cost, $90 historical. */
const legacyFixture = { title: 'Copia anterior', purpose: 'sale', spoolId: 'demo-petg',
  purchasePrice: '10000', netWeightGrams: '1000', grams: '10', hours: '2', minutes: '0', watts: '0',
  electricityPricePerKwh: '0', depreciationPerHour: '10', maintenancePerHour: '20', laborMinutes: '30',
  laborRatePerHour: '100', extraProductionCost: '5', markupPercent: '100', discountType: 'amount',
  discountValue: '0', surchargeType: 'amount', surchargeValue: '0' };
/** A reference record saved before shipping existed: none of the three keys in `form`. */
const referenceFixture = { title: 'Referencia anterior', purpose: 'sale', spoolId: 'demo-petg',
  calculationMode: 'reference', purchasePrice: '10000', netWeightGrams: '1000', grams: '10', hours: '2',
  minutes: '0', watts: '0', electricityPricePerKwh: '0', replacementCost: '0', replacementLifetimeHours: '1',
  errorPercent: '0', multiplierPreset: '2', extraProductionCost: '5', discountType: 'amount',
  discountValue: '0', surchargeType: 'amount', surchargeValue: '0' };

test('the section offers exactly two shipping modes in whole CLP', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await expect(page.locator('#shipping-section')).toBeVisible();
  await expect(page.locator('#shipping-heading')).toHaveText('Envío y empaque');
  await expect(page.locator('#shipping-section .section-head > span:first-child')).toHaveText('05');
  await expect(page.locator('#commercial-heading')).toHaveText('Precio de venta');
  await expect(page.locator('.commercial-section .section-head > span:first-child')).toHaveText('06');
  await expect(page.getByLabel('Caja y empaque · CLP', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Costo de envío · CLP', { exact: true })).toBeVisible();
  // `Lo absorbo yo` collapsed onto `Lo paga el cliente` and was dropped (Log L14).
  await expect(page.locator('#shippingPayer option')).toHaveText(['Solo referencia', 'Lo paga el cliente']);
  await expect(page.locator('#shippingPayer option')).toHaveCount(2);
  await expectWholeCLP(page);
  await expectShippingEmpty(page);
  // Unused packaging is no cost, so it earns no summary row.
  await expect(row(page, 'Empaque')).toHaveCount(0);
  await expect(row(page, 'Envío (solo referencia)')).toHaveCount(0);
  expect(await remoteQuotes(page)).toHaveLength(0);
});

test('packaging is a cost that the sale multiplier raises, and nothing is saved', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  await baseline(page);
  await expect(row(page, 'Empaque')).toHaveCount(0);
  await page.locator('#packagingCost').fill('800');
  await expect(row(page, 'Empaque').locator('strong')).toHaveText('$800');
  await expect(page.locator('#amount-shipping')).toContainText('$800');
  // 7.724,94 + 800 = 8.524,94, and ×2 reaches the price: the multiplier applies to packaging.
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$8.525');
  await expect(row(page, 'Precio base').locator('strong')).toHaveText('$17.050');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$17.050');
  await expect(row(page, 'Ganancia estimada').locator('strong')).toHaveText('$8.525');
  // No shipping was entered, so there is no reference row and the client pays the work only.
  await expect(row(page, 'Envío (solo referencia)')).toHaveCount(0);
  await expect(row(page, 'Envío (lo paga el cliente)')).toHaveCount(0);
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$17.050');
  // Back to zero: the row disappears again, like `Mano de obra`.
  await page.locator('#packagingCost').fill('0');
  await expect(row(page, 'Empaque')).toHaveCount(0);
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$7.725');
  expect(await remoteQuotes(page)).toEqual(before);
});

test('reference shipping is shown without touching any total', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  await baseline(page);
  await page.locator('#shippingCost').fill('4500');
  await expect(page.locator('#shippingPayer')).toHaveValue('reference');
  const shipping = row(page, 'Envío (solo referencia)');
  await expect(shipping.locator('strong')).toHaveText('$4.500');
  await expect(shipping).toHaveClass(/reference-row/);
  // The amount is reported and excluded everywhere: cost, price, profit and client total.
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$7.725');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$15.450');
  await expect(row(page, 'Ganancia estimada').locator('strong')).toHaveText('$7.725');
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$15.450');
  // The subtotal of the section is the packaging, the part that is actually a cost.
  await expect(page.locator('#amount-shipping')).toContainText('$0');
  await expect(row(page, 'Empaque')).toHaveCount(0);
  await expect(row(page, 'Envío (lo paga el cliente)')).toHaveCount(0);
  expect(await remoteQuotes(page)).toEqual(before);
});

test('shipping paid by the client raises only the client total, never the profit', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  await baseline(page);
  await page.locator('#shippingCost').fill('4500');
  await page.locator('#shippingPayer').selectOption('client');
  const shipping = row(page, 'Envío (lo paga el cliente)');
  await expect(shipping.locator('strong')).toHaveText('$4.500');
  await expect(shipping).toHaveClass(/reference-row/);
  await expect(row(page, 'Envío (solo referencia)')).toHaveCount(0);
  // Shipping is added after the multiplier, so it is passed through and earns nothing.
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$7.725');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$15.450');
  await expect(row(page, 'Ganancia estimada').locator('strong')).toHaveText('$7.725');
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$19.950');
  // And back: the same amount stops reaching the client without moving anything else.
  await page.locator('#shippingPayer').selectOption('reference');
  await expect(row(page, 'Envío (solo referencia)').locator('strong')).toHaveText('$4.500');
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$15.450');
  await expect(row(page, 'Ganancia estimada').locator('strong')).toHaveText('$7.725');
  expect(await remoteQuotes(page)).toEqual(before);
});

test('internal and gift work report shipping without ever charging it', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  await baseline(page);
  await page.locator('#packagingCost').fill('800');
  await page.locator('#shippingCost').fill('4500');
  await page.locator('#shippingPayer').selectOption('client');
  for (const [purpose, label] of [['internal', 'Gasto interno estimado'], ['gift', 'Costo de regalo estimado']]) {
    await page.locator('#purpose').selectOption(purpose);
    await expect(row(page, 'Empaque').locator('strong')).toHaveText('$800');
    await expect(row(page, 'Costo total').locator('strong')).toHaveText('$8.525');
    await expect(row(page, label).locator('strong')).toHaveText('$8.525');
    // Nobody is buying it: the amount is reported, never charged, so it is only a reference.
    await expect(row(page, 'Envío (solo referencia)').locator('strong')).toHaveText('$4.500');
    await expect(row(page, 'Envío (lo paga el cliente)')).toHaveCount(0);
    await expect(row(page, 'Total que paga el cliente')).toHaveCount(0);
    await expect(row(page, 'Precio final estimado')).toHaveCount(0);
    await expect(row(page, 'Ganancia estimada')).toHaveCount(0);
  }
  await page.locator('#purpose').selectOption('sale');
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$21.550');
  expect(await remoteQuotes(page)).toEqual(before);
});

test('legacy mode hides shipping and a legacy copy keeps its stored cost', async ({ page }) => {
  await page.goto('/');
  await seedHistoricalQuote(page, remoteForPage(page), legacyFixture);
  const before = await remoteQuotes(page);
  expect(before).toHaveLength(1);
  expect(before[0].form.packagingCost).toBeUndefined();
  expect(before[0].form.shippingPayer).toBeUndefined();
  await page.reload();
  await ready(page);
  // The draft is the current calculation: the section is offered and priced.
  await expect(page.locator('#shipping-section')).toBeVisible();
  await page.locator('#packagingCost').fill('800');
  await page.locator('#shippingCost').fill('4500');
  await page.locator('#shippingPayer').selectOption('client');
  await expect(row(page, 'Empaque').locator('strong')).toHaveText('$800');
  expect(await remoteQuotes(page)).toEqual(before);

  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  await expect(page.locator('#legacy-notice')).toBeVisible();
  // Never offer an input the legacy calculation would silently discard on save.
  await expectShippingHidden(page);
  await expectShippingEmpty(page);
  // The copy is exactly what the existing historical suites pin; it did not change.
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$215');
  await expect(row(page, 'Costos históricos').locator('strong')).toHaveText('$90');
  await expect(row(page, 'Depreciación').locator('strong')).toHaveText('$20');
  await expect(row(page, 'Material').locator('strong')).toHaveText('$100');
  await expect(row(page, 'Otros costos').locator('strong')).toHaveText('$5');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$430');
  await expect(row(page, 'Ganancia estimada').locator('strong')).toHaveText('$215');
  const stored = await remoteQuotes(page);
  expect(stored).toEqual(before);
  expect(stored[0].result.breakdown.packaging).toBeUndefined();
  expect(stored[0].result.totalCost).toBe(215);
  expect(stored[0].result.finalPrice).toBe(430);

  // Starting a current calculation offers the section again, empty.
  await page.getByRole('button', { name: 'Iniciar cálculo actual' }).click();
  await expect(page.locator('#shipping-section')).toBeVisible();
  await expect(page.locator('#shipping-section')).toHaveJSProperty('hidden', false);
  await expectShippingEmpty(page);
  await expect(row(page, 'Empaque')).toHaveCount(0);
  expect(await remoteQuotes(page)).toEqual(before);
});

test('a historical copy never inherits the draft shipping or packaging', async ({ page }) => {
  await page.goto('/');
  await seedHistoricalQuote(page, remoteForPage(page), referenceFixture);
  const before = await remoteQuotes(page);
  expect(before[0].form.shippingCost).toBeUndefined();
  expect(before[0].result.breakdown.packaging).toBe(0);
  expect(before[0].result.shippingAmount).toBe(0);
  expect(before[0].result.totalCost).toBe(105);
  await page.reload();
  await ready(page);
  await page.locator('#packagingCost').fill('800');
  await page.locator('#shippingCost').fill('4500');
  await page.locator('#shippingPayer').selectOption('client');
  await expect(row(page, 'Empaque').locator('strong')).toHaveText('$800');

  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  // Reference copy: the section is offered, but with the record's own absence of shipping.
  await expect(page.locator('#shipping-section')).toBeVisible();
  await expectShippingEmpty(page);
  await expect(page.locator('#amount-shipping')).toContainText('$0');
  await expect(row(page, 'Empaque')).toHaveCount(0);
  await expect(row(page, 'Envío (solo referencia)')).toHaveCount(0);
  await expect(row(page, 'Envío (lo paga el cliente)')).toHaveCount(0);
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$105');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$210');
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$210');
  expect(await remoteQuotes(page)).toEqual(before);
});

test('a reference copy saved with shipping reopens with its own amounts', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  expect(await remoteQuotes(page)).toHaveLength(0);
  await baseline(page);
  await page.locator('#packagingCost').fill('800');
  await page.locator('#shippingCost').fill('4500');
  await page.locator('#shippingPayer').selectOption('client');
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$21.550');
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText('COT-000001');
  const saved = await remoteQuotes(page);
  expect(saved[0].form).toMatchObject({ packagingCost: '800', shippingCost: '4500', shippingPayer: 'client' });
  expect(saved[0].input).toMatchObject({ packagingCost: 800, shippingCost: 4500, shippingPayer: 'client' });
  expect(saved[0].result.breakdown.packaging).toBe(800);
  expect(saved[0].result.shippingAmount).toBe(4500);
  expect(saved[0].result.shippingPaidByClient).toBe(true);
  expect(saved[0].result.totalCost).toBe(8524.94);
  expect(saved[0].result.clientTotal).toBe(21549.88);

  await page.reload();
  await ready(page);
  // A different draft must not leak into the saved record's copy.
  await page.locator('#packagingCost').fill('100');
  await page.locator('#shippingCost').fill('200');
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  await expect(page.locator('#packagingCost')).toHaveValue('800');
  await expect(page.locator('#shippingCost')).toHaveValue('4500');
  await expect(page.locator('#shippingPayer')).toHaveValue('client');
  await expect(row(page, 'Empaque').locator('strong')).toHaveText('$800');
  await expect(row(page, 'Envío (lo paga el cliente)').locator('strong')).toHaveText('$4.500');
  await expect(row(page, 'Total que paga el cliente').locator('strong')).toHaveText('$21.550');
  expect(await remoteQuotes(page)).toEqual(saved);
});
