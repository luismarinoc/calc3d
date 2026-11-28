import { signedInTest as test, expect, remoteQuotes, remoteForPage, seedHistoricalQuote, setQuoteProfilePrice } from './supabase-fixture.mjs';
import { setPrinterCosts } from './printer-fixtures.mjs';

// S2 introduces `Mano de obra` as a current, itemised cost; S7 forbids a saved record
// gaining a cost it was never saved with. Two defects are pinned here:
//   1. the section stayed visible in legacy mode, where `values()` discards it on save;
//   2. a historical copy inherited the draft's workmanship, because the `Abrir copia`
//      handler assigns only the keys present in `saved.form` and never resets the form.
const row = (page, label) => page.locator('#result-content .result-row').filter({ has: page.getByText(label, { exact: true }) });
const workmanshipInputs = ['workmanshipRatePerHour', 'postProcessingMinutes', 'packagingMinutes', 'customerSupportMinutes'];

// Whole CLP and whole minutes only: `step="1"` is deliberate, because a decimal would
// store an amount a cent away from the displayed one (exact numerics server-side, binary
// floats in the browser).
async function fillWorkmanship(page, { rate, post, packaging, support }) {
  for (const [id, value] of Object.entries({ workmanshipRatePerHour: rate, postProcessingMinutes: post,
    packagingMinutes: packaging, customerSupportMinutes: support })) {
    await page.locator(`#${id}`).fill(String(value));
  }
}
/** Admission resets the draft; never type into the form before the account finished mounting. */
async function ready(page) {
  await expect(page.locator('#spool-info')).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}
async function expectWorkmanshipHidden(page) {
  await expect(page.locator('#workmanship-section')).toBeHidden();
  await expect(page.locator('#workmanship-section')).toHaveJSProperty('hidden', true);
  for (const id of workmanshipInputs) await expect(page.locator(`#${id}`), id).toBeHidden();
  await expect(page.locator('#amount-workmanship')).toBeHidden();
  await expect(row(page, 'Mano de obra')).toHaveCount(0);
}
async function expectWorkmanshipEmpty(page) {
  for (const id of workmanshipInputs) await expect(page.locator(`#${id}`), id).toHaveValue('');
}
/** The same legacy fixture `obsolete-summary-costs.pw.mjs` pins: $215 cost, $90 historical. */
const legacyFixture = { title: 'Copia anterior', purpose: 'sale', spoolId: 'demo-petg',
  purchasePrice: '10000', netWeightGrams: '1000', grams: '10', hours: '2', minutes: '0', watts: '0',
  electricityPricePerKwh: '0', depreciationPerHour: '10', maintenancePerHour: '20', laborMinutes: '30',
  laborRatePerHour: '100', extraProductionCost: '5', markupPercent: '100', discountType: 'amount',
  discountValue: '0', surchargeType: 'amount', surchargeValue: '0' };
/** A reference record saved before workmanship existed: none of the four keys in `form`. */
const referenceFixture = { title: 'Referencia anterior', purpose: 'sale', spoolId: 'demo-petg',
  calculationMode: 'reference', purchasePrice: '10000', netWeightGrams: '1000', grams: '10', hours: '2',
  minutes: '0', watts: '0', electricityPricePerKwh: '0', replacementCost: '0', replacementLifetimeHours: '1',
  errorPercent: '0', multiplierPreset: '2', extraProductionCost: '5', discountType: 'amount',
  discountValue: '0', surchargeType: 'amount', surchargeValue: '0' };

test('legacy mode hides workmanship and a legacy copy keeps its stored cost', async ({ page }) => {
  await page.goto('/');
  await seedHistoricalQuote(page, remoteForPage(page), legacyFixture);
  const before = await remoteQuotes(page);
  expect(before).toHaveLength(1);
  expect(before[0].form.workmanshipRatePerHour).toBeUndefined();
  await page.reload();
  await ready(page);
  // The draft is the current calculation: the section is offered and priced.
  await expect(page.locator('#workmanship-section')).toBeVisible();
  await fillWorkmanship(page, { rate: 6000, post: 10, packaging: 5, support: 5 });
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$2.000');
  await expect(page.locator('#amount-workmanship')).toContainText('20 min');
  expect(await remoteQuotes(page)).toEqual(before);

  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  await expect(page.locator('#legacy-notice')).toBeVisible();
  // Never offer an input the legacy calculation would silently discard on save.
  await expectWorkmanshipHidden(page);
  await expectWorkmanshipEmpty(page);
  // The copy is exactly what the existing historical suites pin; it did not change.
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$215');
  await expect(row(page, 'Costos históricos').locator('strong')).toHaveText('$90');
  await expect(row(page, 'Depreciación').locator('strong')).toHaveText('$20');
  await expect(row(page, 'Material').locator('strong')).toHaveText('$100');
  await expect(row(page, 'Otros costos').locator('strong')).toHaveText('$5');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$430');
  const stored = await remoteQuotes(page);
  expect(stored).toEqual(before);
  expect(stored[0].number).toBe('COT-000001');
  expect(stored[0].result.breakdown).toMatchObject({ material: 100, depreciation: 20, maintenance: 40, labor: 50, extras: 5 });
  expect(stored[0].result.breakdown.workmanship).toBeUndefined();
  expect(stored[0].result.totalCost).toBe(215);
  expect(stored[0].result.finalPrice).toBe(430);

  // Starting a current calculation offers the section again, empty.
  await page.getByRole('button', { name: 'Iniciar cálculo actual' }).click();
  await expect(page.locator('#workmanship-section')).toBeVisible();
  await expect(page.locator('#workmanship-section')).toHaveJSProperty('hidden', false);
  for (const id of workmanshipInputs) await expect(page.locator(`#${id}`), id).toBeVisible();
  await expectWorkmanshipEmpty(page);
  // Unused labour is charged nothing, so it earns no summary row.
  await expect(row(page, 'Mano de obra')).toHaveCount(0);
  expect(await remoteQuotes(page)).toEqual(before);
});

test('a historical copy never inherits the draft workmanship, legacy or reference', async ({ page }) => {
  await page.goto('/');
  await seedHistoricalQuote(page, remoteForPage(page), referenceFixture);
  const before = await remoteQuotes(page);
  expect(before[0].form.postProcessingMinutes).toBeUndefined();
  expect(before[0].result.breakdown.workmanship).toBe(0);
  expect(before[0].result.totalCost).toBe(105);
  await page.reload();
  await ready(page);
  await fillWorkmanship(page, { rate: 6000, post: 10, packaging: 5, support: 15 });
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$3.000');
  await expect(page.locator('#amount-workmanship')).toContainText('30 min');

  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  // Reference copy: the section is offered, but with the record's own absence of labour.
  await expect(page.locator('#workmanship-section')).toBeVisible();
  await expectWorkmanshipEmpty(page);
  await expect(page.locator('#amount-workmanship')).toContainText('0 min');
  await expect(row(page, 'Mano de obra')).toHaveCount(0);
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$105');
  await expect(row(page, 'Material').locator('strong')).toHaveText('$100');
  await expect(row(page, 'Otros costos').locator('strong')).toHaveText('$5');
  expect(await remoteQuotes(page)).toEqual(before);
});

test('a reference copy saved with workmanship reopens with its own rate and minutes', async ({ page }) => {
  await page.goto('/');
  expect(await remoteQuotes(page)).toHaveLength(0);
  await setPrinterCosts(page, { watts: 130, electricityPricePerKwh: 230, replacementCost: 220000, replacementLifetimeHours: 4320 });
  await setQuoteProfilePrice(page, 22000);
  for (const [id, value] of Object.entries({ grams: '294', hours: '11', minutes: '0', errorPercent: '5' })) {
    await page.locator(`#${id}`).fill(value);
  }
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$7.725');
  await fillWorkmanship(page, { rate: 6000, post: 10, packaging: 5, support: 15 });
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$3.000');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$10.725');
  expect(await remoteQuotes(page)).toHaveLength(0);
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText('COT-000001');
  const saved = await remoteQuotes(page);
  expect(saved).toHaveLength(1);
  expect(saved[0].form).toMatchObject({ workmanshipRatePerHour: '6000', postProcessingMinutes: '10',
    packagingMinutes: '5', customerSupportMinutes: '15' });
  expect(saved[0].input).toMatchObject({ workmanshipRatePerHour: 6000, postProcessingMinutes: 10,
    packagingMinutes: 5, customerSupportMinutes: 15 });
  expect(saved[0].result.breakdown.workmanship).toBe(3000);
  expect(saved[0].result.totalCost).toBe(10724.94);

  await page.reload();
  await ready(page);
  // A different draft must not leak into the saved record's copy.
  await fillWorkmanship(page, { rate: 1200, post: 1, packaging: 2, support: 3 });
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$120');
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  await expect(page.locator('#workmanship-section')).toBeVisible();
  for (const [id, value] of Object.entries({ workmanshipRatePerHour: '6000', postProcessingMinutes: '10',
    packagingMinutes: '5', customerSupportMinutes: '15' })) {
    await expect(page.locator(`#${id}`), id).toHaveValue(value);
  }
  await expect(page.locator('#amount-workmanship')).toContainText('30 min');
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$3.000');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$10.725');
  expect(await remoteQuotes(page)).toEqual(saved);
});

// S2/L14: switching unit changes how a time is expressed, never how long it is. The cost must
// not move when the selector moves, and the domain must keep receiving whole minutes.
test('switching the time unit converts the fields and leaves the cost untouched', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  await fillWorkmanship(page, { rate: 6000, post: 30, packaging: 15, support: 0 });
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$4.500');
  await expect(page.locator('label[for="postProcessingMinutes"] .time-label')).toHaveText('Post-procesado · min');

  // To hours: 30 and 15 minutes become 0.5 and 0.25 hours, and the amount does not move.
  await page.locator('#workmanshipUnit').selectOption('hours');
  for (const [id, caption] of [['postProcessingMinutes', 'Post-procesado'], ['packagingMinutes', 'Empaque'],
    ['customerSupportMinutes', 'Atención al cliente']]) {
    await expect(page.locator(`label[for="${id}"] .time-label`)).toHaveText(`${caption} · hrs`);
  }
  await expect(page.locator('#postProcessingMinutes')).toHaveValue('0.5');
  await expect(page.locator('#packagingMinutes')).toHaveValue('0.25');
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$4.500');

  // And back: the same worked time returns to minutes with the same cost.
  await page.locator('#workmanshipUnit').selectOption('minutes');
  await expect(page.locator('label[for="postProcessingMinutes"] .time-label')).toHaveText('Post-procesado · min');
  await expect(page.locator('#postProcessingMinutes')).toHaveValue('30');
  await expect(page.locator('#packagingMinutes')).toHaveValue('15');
  await expect(row(page, 'Mano de obra').locator('strong')).toHaveText('$4.500');
  expect(await remoteQuotes(page)).toEqual(before);
});
