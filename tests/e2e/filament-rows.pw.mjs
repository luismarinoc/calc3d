import { signedInTest as test, expect, remoteQuotes, remoteForPage, seedHistoricalQuote, setQuoteProfilePrice } from './supabase-fixture.mjs';
import { setPrinterCosts } from './printer-fixtures.mjs';

// S4 turns Material into a list of filaments: row 1 is the existing `spoolId`/`grams`
// pair and rows 2 to 4 are the indexed fields the server accepts. S7 forbids a saved
// record gaining a cost it was never saved with, so the extra rows are hidden in legacy
// mode and cleared when a historical copy is opened — the same two defects
// `workmanship-isolation.pw.mjs` and `shipping-packaging.pw.mjs` pin (Log L13).
const row = (page, label) => page.locator('#result-content .result-row').filter({ has: page.getByText(label, { exact: true }) });
/** An extra row chooses its bobina through the same search dialog row 1 uses. */
async function pickRowSpool(page, index, label) {
  await page.locator(`#filament-row-${index} .spool-picker-trigger`).click();
  const dialog = page.locator(`#filament-row-${index}`).locator('dialog.filament-dialog');
  // One click chooses and closes the dialog; the confirm button belongs to the keyboard path only.
  await dialog.locator(`#filament-row-${index}-picker-list [role="option"]`)
    .filter({ hasText: label }).click();
  await expect(dialog).toBeHidden();
}
const extraRows = [2, 3, 4];
const extraInputs = extraRows.flatMap(index => [`filamentSpoolId${index}`, `filamentGrams${index}`]);

/** Admission resets the draft; never type into the form before the account finished mounting. */
async function ready(page) {
  await expect(page.locator('#spool-info')).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}
/**
 * A second catalogue identity seeded into the fake server exactly as `signIn` seeds the
 * first, and as `calculator-brand-colors.pw.mjs` and `brand-management.pw.mjs` seed theirs.
 * Writing it through `calc3d_save_spool_profile` is not available here: `main` restricted
 * common spool maintenance to admins, and these tests must keep driving the calculator as
 * an ordinary member, so the catalogue is a precondition rather than a member action.
 */
async function addSpoolProfile(page, remote, { id, name, material, purchasePrice, netWeightGrams = 1000 }) {
  remote.profiles.push({ id, owner_id: remote.user.id, name, material, brand: 'Prueba',
    purchase_price: purchasePrice, net_weight_grams: netWeightGrams, revision: 1,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' });
  await page.reload();
  await ready(page);
}
/** The fixture-owned identity of the second spool, distinct from the one `signIn` seeds. */
const secondProfile = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'PLA rojo', material: 'PLA', purchasePrice: 30000 };
/** The round reference baseline the existing suites pin: $7.725 cost, $15.450 price. */
async function baseline(page) {
  await setPrinterCosts(page, { watts: 130, electricityPricePerKwh: 230, replacementCost: 220000, replacementLifetimeHours: 4320 });
  await setQuoteProfilePrice(page, 22000);
  for (const [id, value] of Object.entries({ grams: '294', hours: '11', minutes: '0', errorPercent: '5' })) {
    await page.locator(`#${id}`).fill(value);
  }
  await expect(row(page, 'Material').locator('strong')).toHaveText('$6.468');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$7.725');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$15.450');
}
async function expectRowsHidden(page) {
  for (const index of extraRows) await expect(page.locator(`#filament-row-${index}`), `row ${index}`).toBeHidden();
  for (const id of extraInputs) await expect(page.locator(`#${id}`), id).toBeHidden();
  await expect(page.locator('#add-filament')).toBeHidden();
}
async function expectRowsEmpty(page) {
  for (const id of extraInputs) await expect(page.locator(`#${id}`), id).toHaveValue('');
}
/** Only the rows up to `visible` are offered; the rest stay out of the form. */
async function expectVisibleRows(page, visible) {
  for (const index of extraRows) {
    const shown = index <= visible;
    await expect(page.locator(`#filament-row-${index}`), `row ${index} at ${visible}`)[shown ? 'toBeVisible' : 'toBeHidden']();
  }
  // Four is the ceiling the server enforces: at the ceiling there is nothing left to add.
  await expect(page.locator('#add-filament'))[visible >= 4 ? 'toBeHidden' : 'toBeVisible']();
}
/** The same legacy fixture `obsolete-summary-costs.pw.mjs` pins: $215 cost, $90 historical. */
const legacyFixture = { title: 'Copia anterior', purpose: 'sale', spoolId: 'demo-petg',
  purchasePrice: '10000', netWeightGrams: '1000', grams: '10', hours: '2', minutes: '0', watts: '0',
  electricityPricePerKwh: '0', depreciationPerHour: '10', maintenancePerHour: '20', laborMinutes: '30',
  laborRatePerHour: '100', extraProductionCost: '5', markupPercent: '100', discountType: 'amount',
  discountValue: '0', surchargeType: 'amount', surchargeValue: '0' };
/** A reference record saved before multi-filament existed: no indexed field in `form`. */
const referenceFixture = { title: 'Referencia anterior', purpose: 'sale', spoolId: 'demo-petg',
  calculationMode: 'reference', purchasePrice: '10000', netWeightGrams: '1000', grams: '10', hours: '2',
  minutes: '0', watts: '0', electricityPricePerKwh: '0', replacementCost: '0', replacementLifetimeHours: '1',
  errorPercent: '0', multiplierPreset: '2', extraProductionCost: '5', discountType: 'amount',
  discountValue: '0', surchargeType: 'amount', surchargeValue: '0' };

test('the draft starts with one filament and offers rows up to the ceiling of four', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  // Row 1 is the existing pair, untouched.
  await expect(page.locator('#spoolId')).toBeAttached();
  await expect(page.locator('#grams')).toHaveValue('74');
  await expectVisibleRows(page, 1);
  await expectRowsEmpty(page);
  await expect(page.locator('#add-filament')).toHaveText('+ Agregar filamento');

  for (const visible of [2, 3, 4]) {
    await page.locator('#add-filament').click();
    await expectVisibleRows(page, visible);
    // Each added row picks from the catalogue, so its price is never typed by hand.
    await expect(page.locator(`#filamentSpoolId${visible}`)).not.toHaveValue('');
    await expect(page.locator(`#filamentGrams${visible}`)).toHaveValue('');
  }
  // Removing the middle row keeps the rows contiguous and offers the fourth again.
  await page.locator(`#filamentGrams3`).fill('12');
  await page.locator('#filament-row-3').getByRole('button', { name: 'Quitar filamento 3' }).click();
  await expectVisibleRows(page, 3);
  await expect(page.locator('#filamentGrams3')).toHaveValue('');
  await expect(page.locator('#filamentSpoolId4')).toHaveValue('');
  for (const index of [3, 2]) {
    await page.locator(`#filament-row-${index}`).getByRole('button', { name: `Quitar filamento ${index}` }).click();
  }
  await expectVisibleRows(page, 1);
  await expectRowsEmpty(page);
  expect(await remoteQuotes(page)).toEqual(before);
});

test('a second filament raises the material and the total at its own price', async ({ page, remote }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  await addSpoolProfile(page, remote, secondProfile);
  await baseline(page);
  await expect(page.locator('#amount-material')).toContainText('$6.468');
  await expect(page.locator('#amount-material')).toContainText('294 g');
  await expect(page.locator('#amount-material')).not.toContainText('colores');

  await page.locator('#add-filament').click();
  // The extra row offers the same catalogue the first row uses, through the same dialog. The
  // empty choice is gone on purpose: the row's own "Quitar filamento" button removes it.
  await expect(page.locator('#filament-row-2-picker-list [role="option"]')).toHaveText(
    ['PETG 1 kg · PETG · Prueba', 'PLA rojo · PLA · Prueba']);
  await pickRowSpool(page, 2, 'PLA rojo · PLA · Prueba');
  await page.locator('#filamentGrams2').fill('100');
  // 294 g at 22 CLP/g plus 100 g at 30 CLP/g, and the allowance follows the whole material.
  await expect(row(page, 'Material').locator('strong')).toHaveText('$9.468');
  await expect(row(page, 'Imprevistos').locator('strong')).toHaveText('$518');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$10.875');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$21.750');
  // The subtotal is the whole material and the caption the weight of the whole job.
  await expect(page.locator('#amount-material')).toContainText('$9.468');
  await expect(page.locator('#amount-material')).toContainText('394 g · 2 colores');

  // Back to one filament: the material, the total and the caption all return.
  await page.locator('#filament-row-2').getByRole('button', { name: 'Quitar filamento 2' }).click();
  await expect(row(page, 'Material').locator('strong')).toHaveText('$6.468');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$7.725');
  await expect(page.locator('#amount-material')).toContainText('294 g');
  await expect(page.locator('#amount-material')).not.toContainText('colores');
  expect(await remoteQuotes(page)).toEqual(before);
});

test('legacy mode hides the extra filament rows and a legacy copy keeps its stored cost', async ({ page }) => {
  await page.goto('/');
  await seedHistoricalQuote(page, remoteForPage(page), legacyFixture);
  const before = await remoteQuotes(page);
  expect(before).toHaveLength(1);
  expect(before[0].form.filamentSpoolId2).toBeUndefined();
  await page.reload();
  await ready(page);
  // The draft is the current calculation: the rows are offered and priced.
  await page.locator('#add-filament').click();
  await page.locator('#filamentGrams2').fill('100');
  await expect(page.locator('#amount-material')).toContainText('colores');
  expect(await remoteQuotes(page)).toEqual(before);

  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  await expect(page.locator('#legacy-notice')).toBeVisible();
  // Never offer an input the legacy calculation would silently discard on save.
  await expectRowsHidden(page);
  await expectRowsEmpty(page);
  // The first row and the copy are exactly what the existing historical suites pin.
  await expect(page.locator('#grams')).toHaveValue('10');
  await expect(page.locator('#amount-material')).toContainText('10 g');
  await expect(page.locator('#amount-material')).not.toContainText('colores');
  await expect(row(page, 'Material').locator('strong')).toHaveText('$100');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$215');
  await expect(row(page, 'Costos históricos').locator('strong')).toHaveText('$90');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$430');
  const stored = await remoteQuotes(page);
  expect(stored).toEqual(before);
  expect(stored[0].input.filaments).toBeUndefined();
  expect(stored[0].result.totalCost).toBe(215);

  // Starting a current calculation offers the rows again, empty and back to one filament.
  await page.getByRole('button', { name: 'Iniciar cálculo actual' }).click();
  await expectVisibleRows(page, 1);
  await expectRowsEmpty(page);
  expect(await remoteQuotes(page)).toEqual(before);
});

test('a historical copy never inherits the draft extra filaments', async ({ page }) => {
  await page.goto('/');
  await seedHistoricalQuote(page, remoteForPage(page), referenceFixture);
  const before = await remoteQuotes(page);
  expect(before[0].form.filamentGrams2).toBeUndefined();
  expect(before[0].input.filaments).toBeUndefined();
  expect(before[0].result.filamentGrams).toBe(10);
  expect(before[0].result.totalCost).toBe(105);
  await page.reload();
  await ready(page);
  await page.locator('#add-filament').click();
  await page.locator('#filamentGrams2').fill('100');
  await expect(page.locator('#amount-material')).toContainText('colores');

  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  // Reference copy: the rows are offered, but with the record's own single filament.
  await expectVisibleRows(page, 1);
  await expectRowsEmpty(page);
  await expect(page.locator('#amount-material')).toContainText('$100');
  await expect(page.locator('#amount-material')).toContainText('10 g');
  await expect(page.locator('#amount-material')).not.toContainText('colores');
  await expect(row(page, 'Material').locator('strong')).toHaveText('$100');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$105');
  await expect(row(page, 'Precio final estimado').locator('strong')).toHaveText('$210');
  expect(await remoteQuotes(page)).toEqual(before);
});

test('a reference copy saved with two filaments reopens with both', async ({ page, remote }) => {
  await page.goto('/');
  await ready(page);
  expect(await remoteQuotes(page)).toHaveLength(0);
  await addSpoolProfile(page, remote, secondProfile);
  await baseline(page);
  await page.locator('#add-filament').click();
  await pickRowSpool(page, 2, 'PLA rojo · PLA · Prueba');
  await page.locator('#filamentGrams2').fill('100');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$10.875');
  const secondSpool = await page.locator('#filamentSpoolId2').inputValue();
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText('COT-000001');
  const saved = await remoteQuotes(page);
  expect(saved).toHaveLength(1);
  expect(saved[0].form).toMatchObject({ filamentSpoolId2: secondSpool, filamentGrams2: '100' });
  expect(saved[0].input.filaments).toHaveLength(2);
  expect(saved[0].input.filaments[1]).toMatchObject({ purchasePrice: 30000, netWeightGrams: 1000, grams: 100 });
  expect(saved[0].result.breakdown.material).toBe(9468);
  expect(saved[0].result.filamentGrams).toBe(394);
  expect(saved[0].result.totalCost).toBe(10874.94);

  await page.reload();
  await ready(page);
  // A different draft must not leak into the saved record's copy.
  await page.locator('#add-filament').click();
  await page.locator('#filamentGrams2').fill('7');
  await page.locator('#add-filament').click();
  await page.locator('#filamentGrams3').fill('9');
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  await expectVisibleRows(page, 2);
  await expect(page.locator('#filamentSpoolId2')).toHaveValue(secondSpool);
  await expect(page.locator('#filamentGrams2')).toHaveValue('100');
  await expect(page.locator('#filamentSpoolId3')).toHaveValue('');
  await expect(page.locator('#filamentGrams3')).toHaveValue('');
  await expect(row(page, 'Material').locator('strong')).toHaveText('$9.468');
  await expect(row(page, 'Costo total').locator('strong')).toHaveText('$10.875');
  await expect(page.locator('#amount-material')).toContainText('394 g · 2 colores');
  expect(await remoteQuotes(page)).toEqual(saved);
});
