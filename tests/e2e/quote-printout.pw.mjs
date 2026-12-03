import { signedInTest as test, expect, remoteQuotes } from './supabase-fixture.mjs';

// S1-S4 and S9: the quotation can be taken away as a PDF. The browser's own print-to-PDF is used,
// so the printed sheet must be the quotation itself, not a screenshot of the editing page, it must
// carry the server-assigned number, and it must leave the owner's costing behind.
// S9 repeals S5: the button no longer saves. It is visible at all times and enabled only while the
// quotation on screen already has a folio, so «a delivered PDF always carries a registered folio»
// is now reached by gating instead of by saving.
const BASE_TITLE = 'Calc3D · Calculadora de impresión 3D';
const longDate = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });
const clp = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
const isoDay = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
const plusDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);

async function ready(page) {
  await expect(page.locator('#spool-info')).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}

/** Print-to-PDF cannot be driven, so record the filename the dialog would have been given. */
async function interceptPrint(page) {
  await page.evaluate(() => {
    window.__prints = [];
    window.print = () => window.__prints.push(document.title);
  });
}
const prints = page => page.evaluate(() => window.__prints);
/**
 * The print stub is the only signal that the handler finished, and CI is slower than a laptop:
 * every read of the list waits on the list itself, never on feedback text.
 */
const printsSettle = (page, count) => page.waitForFunction(n => window.__prints.length >= n, count);
/**
 * S9: the folio comes from Guardar, so every printing test registers the quotation first. The
 * button is only then enabled, which is also the condition that proves the save landed.
 */
async function save(page, number) {
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText(number);
  await expect(page.locator('#print-quote')).toBeEnabled();
}

// S9, the owner's words: «El botón de "Generar PDF" solo está habilitado cuando ya está guardado.»
test('the PDF button stays visible but is withheld until the quotation has a folio', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const button = page.locator('#print-quote');
  const note = page.locator('#print-note');
  // A draft has no folio: the action is offered, visibly, with the reason it cannot act yet.
  await expect(button).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(note).toBeVisible();
  await expect(note).toContainText('Guardar');
  expect(await remoteQuotes(page)).toEqual([]);

  await save(page, 'COT-000001');
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  await expect(note).toBeHidden();

  // The folio lives in memory only, so a reload is an unsaved draft again, which is what it is.
  await page.reload();
  await ready(page);
  await expect(button).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(note).toContainText('Guardar');

  // Opened from the history, the quotation on screen does have a folio: the PDF is enabled.
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  await expect(button).toBeEnabled();
  await expect(note).toBeHidden();
});

// S9: there is nothing left to save when printing, so the printout cannot register anything.
test('the printout of a saved quotation stores nothing new', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  expect(await remoteQuotes(page)).toEqual([]);
  await interceptPrint(page);
  await save(page, 'COT-000001');
  const before = await remoteQuotes(page);
  expect(before).toHaveLength(1);

  await page.locator('#print-quote').click();
  await printsSettle(page, 1);
  expect(await prints(page)).toHaveLength(1);
  const after = await remoteQuotes(page);
  expect(after).toEqual(before);
  expect(after[0].number).toBe('COT-000001');
  expect(await page.locator('#history-list .history-item').count()).toBe(1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#quote-sheet')).toContainText('COT-000001');
  await page.emulateMedia({ media: 'screen' });
});

test('the printed sheet carries the saved quotation and leaves the editing page behind', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#title').fill('Soporte de escritorio');
  await page.locator('#client-toggle').click();
  await page.locator('#client-name').fill('Ferretería Lo Prado');
  await page.locator('#grams').blur();
  await interceptPrint(page);

  await save(page, 'COT-000001');
  const issued = new Date();
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);

  await page.emulateMedia({ media: 'print' });
  const sheet = page.locator('#quote-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet).toContainText('Calc3D');
  await expect(sheet).toContainText('TBEMA Impresión 3D');
  await expect(sheet).toContainText('COT-000001');
  await expect(sheet).toContainText('Soporte de escritorio');
  await expect(sheet).toContainText('Ferretería Lo Prado');
  await expect(sheet).toContainText(`Emitida el ${longDate.format(issued)}`);
  await expect(sheet).toContainText(`Válida hasta el ${longDate.format(plusDays(issued, 15))}`);
  await expect(sheet).toContainText('Valores en pesos chilenos. No incluye IVA.');
  const [record] = await remoteQuotes(page);
  await expect(page.locator('#sheet-total')).toHaveText(clp.format(record.result.finalPrice));
  // S6 is not implemented: with no shop contact loaded the line is omitted, never a placeholder.
  await expect(page.locator('#sheet-contact')).toBeEmpty();
  await expect(sheet).not.toContainText('tu-correo');

  // What must not reach paper: the editing page, the actions, and the costing panel itself.
  for (const selector of ['#quote-form', '.tabs', '.topbar', '#save', '#print-quote', '.result']) {
    await expect(page.locator(selector), selector).toBeHidden();
  }

  await page.emulateMedia({ media: 'screen' });
  await expect(page.locator('#quote-form')).toBeVisible();
  await expect(sheet).toBeHidden();
});

test('the printed sheet keeps the internal costing off paper', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#title').fill('Soporte de escritorio');
  await page.locator('#client-toggle').click();
  await page.locator('#client-name').fill('Ferretería Lo Prado');
  // Every block the owner costs internally: material, production, workmanship, packaging, shipping.
  await page.locator('#extraProductionCost').fill('1500');
  await page.locator('#workmanshipRatePerHour').fill('6000');
  await page.locator('#postProcessingMinutes').fill('20');
  await page.locator('#packagingCost').fill('900');
  await page.locator('#shippingCost').fill('4500');
  await page.locator('#shippingPayer').selectOption('client');
  await page.locator('#discountType').selectOption('percent');
  await page.locator('#discountValue').fill('10');
  await page.locator('#shippingCost').blur();
  await interceptPrint(page);
  await save(page, 'COT-000001');
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);

  await page.emulateMedia({ media: 'print' });
  const printed = await page.locator('body').innerText();
  for (const term of ['Costo total', 'Precio base', 'Ganancia estimada', 'Material', 'Electricidad',
    'Desgaste', 'Imprevistos', 'Mano de obra', 'Otros costos', 'Costos históricos', 'Multiplicador',
    'Resumen del cálculo', 'ESTIMACIÓN EN VIVO', 'Gasto interno', 'Total que paga el cliente',
    'PETG', 'Prueba', 'Bambu Lab']) {
    expect(printed, term).not.toContain(term);
  }
  // No grams, no weight, no material identity, and no hour or minute token anywhere.
  expect(printed).not.toMatch(/\d\s*g\b/u);
  expect(printed).not.toMatch(/\d\s*(?:h|hrs?|horas?|min|mins?|minutos?)\b/iu);
  // No cost-share percentage: the only percentages allowed are the ones the client is quoted.
  expect(await page.locator('#quote-sheet .share').count()).toBe(0);
  for (const line of printed.match(/[^\n]*%[^\n]*/gu) ?? []) {
    expect(line.trim(), line).toMatch(/^(?:Descuento|Recargo)\b/u);
  }
  await page.emulateMedia({ media: 'screen' });
});

test('a zero discount, a zero surcharge and a reference-only shipping print no line', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#shippingCost').fill('4500');
  await expect(page.locator('#shippingPayer')).toHaveValue('reference');
  await page.locator('#shippingCost').blur();
  await interceptPrint(page);
  await save(page, 'COT-000001');
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);

  await page.emulateMedia({ media: 'print' });
  const sheet = page.locator('#quote-sheet');
  await expect(page.locator('#sheet-adjust > *')).toHaveCount(0);
  await expect(sheet).not.toContainText('Descuento');
  await expect(sheet).not.toContainText('Recargo');
  await expect(sheet).not.toContainText('Envío');
  await expect(sheet).not.toContainText('Solo referencia');

  // The same three lines appear exactly when the client is actually charged for them.
  await page.emulateMedia({ media: 'screen' });
  await page.locator('#discountType').selectOption('percent');
  await page.locator('#discountValue').fill('10');
  await page.locator('#surchargeType').selectOption('amount');
  await page.locator('#surchargeValue').fill('1200');
  await page.locator('#shippingPayer').selectOption('client');
  await page.locator('#surchargeValue').blur();
  await save(page, 'COT-000002');
  await page.locator('#print-quote').click();
  await printsSettle(page, 2);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#sheet-adjust > *')).toHaveCount(3);
  await expect(sheet).toContainText('Descuento');
  await expect(sheet).toContainText('Recargo');
  await expect(sheet).toContainText('Envío');
  const record = (await remoteQuotes(page)).find(row => row.number === 'COT-000002');
  await expect(page.locator('#sheet-total')).toHaveText(clp.format(record.result.clientTotal));
  await page.emulateMedia({ media: 'screen' });
});

test('the print filename carries the number, the job and the client, and the title is restored', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await interceptPrint(page);
  await page.locator('#title').fill('Pieza con Ñandú & tildes áéí');
  await page.locator('#client-toggle').click();
  await page.locator('#client-name').fill('Ferretería Lo Prado');
  await page.locator('#grams').blur();
  const day = isoDay(new Date());

  await save(page, 'COT-000001');
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);
  expect(await prints(page)).toEqual([`cotizacion-COT-000001-pieza-con-nandu-tildes-aei-ferreteria-lo-prado-${day}`]);
  expect(await page.title()).toBe(BASE_TITLE);

  // No client: no double hyphen and no trailing hyphen where the name would have been.
  await page.locator('#client-name').fill('');
  await save(page, 'COT-000002');
  await page.locator('#print-quote').click();
  await printsSettle(page, 2);
  expect((await prints(page))[1]).toBe(`cotizacion-COT-000002-pieza-con-nandu-tildes-aei-${day}`);

  // A long job is bounded, and the bound never leaves a trailing hyphen behind.
  await page.locator('#title').fill('Soportes de exhibición para mostradores de la ferretería');
  await save(page, 'COT-000003');
  await page.locator('#print-quote').click();
  await printsSettle(page, 3);
  expect((await prints(page))[2]).toBe(`cotizacion-COT-000003-soportes-de-exhibicion-para-mostradores-${day}`);
  expect(await page.title()).toBe(BASE_TITLE);
});

// S9 replaces the save-then-print affordance: a save that fails mints no folio, so the printout
// stays withheld instead of being attempted and abandoned.
test('a failed save leaves the printout withheld and the page as it was', async ({ page, remote }) => {
  await page.goto('/');
  await ready(page);
  await interceptPrint(page);
  remote.fail = '/rpc/calc3d_save_quote';
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText('Network denied');
  // The real condition, not the feedback text: with no folio the action cannot act, and the
  // button being disabled again is the signal that the save it awaited has finished.
  await expect(page.locator('#print-quote')).toBeDisabled();
  await expect(page.locator('#print-note')).toContainText('Guardar');
  expect(await prints(page)).toEqual([]);
  expect(await remoteQuotes(page)).toEqual([]);
  expect(await page.title()).toBe(BASE_TITLE);
  await expect(page.locator('#quote-form')).toBeVisible();
  await expect(page.locator('#quote-sheet')).toBeHidden();

  // The affordance is the existing one: clearing the failure lets Guardar mint the folio the
  // printout needs. The print below also proves the stub does record.
  remote.fail = null;
  await save(page, 'COT-000001');
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);
  expect(await prints(page)).toHaveLength(1);
});

test('reprinting the same quotation does not mint a second number', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#title').fill('Soporte de escritorio');
  await page.locator('#grams').blur();
  await interceptPrint(page);

  await save(page, 'COT-000001');
  // A reprint of the very same quotation: the folio is a commercial correlative, not a counter
  // of print dialogs. The button cannot save at all now, so asking again registers nothing.
  await page.locator('#print-quote').click();
  await page.locator('#print-quote').click();
  await printsSettle(page, 2);
  const records = await remoteQuotes(page);
  expect(records).toHaveLength(1);
  expect(records[0].number).toBe('COT-000001');
  expect(await prints(page)).toEqual([
    `cotizacion-COT-000001-soporte-de-escritorio-${isoDay(new Date())}`,
    `cotizacion-COT-000001-soporte-de-escritorio-${isoDay(new Date())}`,
  ]);
  expect(await page.locator('#history-list .history-item').count()).toBe(1);
});

test('Guardar then PDF registers the quotation once', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#title').fill('Soporte de escritorio');
  await page.locator('#grams').blur();
  await interceptPrint(page);
  await save(page, 'COT-000001');
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);
  expect(await remoteQuotes(page)).toHaveLength(1);
  expect(await prints(page)).toEqual([`cotizacion-COT-000001-soporte-de-escritorio-${isoDay(new Date())}`]);
});

// The server has no UPDATE path for a quotation, so an edited one can only be registered anew.
// Neither outcome may be silent: a reprint cannot register anything at all under S9, and a new
// registration names the folio it did not touch.
test('a reprint registers nothing, and an edited quotation says it is a new one', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#title').fill('Soporte de escritorio');
  await page.locator('#grams').blur();
  await interceptPrint(page);

  await save(page, 'Número COT-000001');
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);
  // Printing is not a registration: no second folio is minted and nothing is said about one.
  await expect(page.locator('#feedback')).toContainText('Número COT-000001');
  await expect(page.locator('#feedback')).not.toContainText('COT-000002');
  expect(await remoteQuotes(page)).toHaveLength(1);

  await page.locator('#title').fill('Soporte de escritorio reforzado');
  await page.locator('#grams').blur();
  await save(page, 'Número COT-000002');
  await expect(page.locator('#feedback')).toContainText('COT-000001 no se modificó');
  const records = await remoteQuotes(page);
  expect(records.map(row => row.number).sort()).toEqual(['COT-000001', 'COT-000002']);
  expect(records.find(row => row.number === 'COT-000001').title).toBe('Soporte de escritorio');
});

test('a copy opened from the history reprints its own folio and never reuses it to save', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#title').fill('Soporte de escritorio');
  await page.locator('#grams').blur();
  await interceptPrint(page);
  await save(page, 'COT-000001');

  // «Abrir copia» puts a registered quotation back on screen, so its own folio is what the
  // printout carries — with the date it was issued, not today's.
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta de COT-000001');
  const [original] = await remoteQuotes(page);
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);
  expect((await prints(page))[0])
    .toBe(`cotizacion-COT-000001-soporte-de-escritorio-${isoDay(new Date(original.savedAt))}`);
  expect(await remoteQuotes(page)).toHaveLength(1);

  // Saving it is a different matter: the copy is another quotation and must earn its own folio.
  await save(page, 'Número COT-000002');
  await page.locator('#print-quote').click();
  await printsSettle(page, 2);
  const records = await remoteQuotes(page);
  expect(records.map(row => row.number).sort()).toEqual(['COT-000001', 'COT-000002']);
  expect((await prints(page))[1]).toBe(`cotizacion-COT-000002-soporte-de-escritorio-${isoDay(new Date())}`);
});

// Advisory: Cmd+P without the button put a numberless sheet, or a `TOTAL $0` one for a
// non-sale purpose, on paper. With no folio there is no quotation to hand over, so no sheet.
test('printing a draft with no folio puts no sheet on paper', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#quote-sheet')).toBeHidden();

  await page.emulateMedia({ media: 'screen' });
  for (const purpose of ['internal', 'gift']) {
    await page.locator('#purpose').selectOption(purpose);
    await page.emulateMedia({ media: 'print' });
    await expect(page.locator('#quote-sheet'), purpose).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
  }

  // Once the folio exists the sheet is exactly what prints.
  await page.locator('#purpose').selectOption('sale');
  await interceptPrint(page);
  await save(page, 'COT-000001');
  await page.locator('#print-quote').click();
  await printsSettle(page, 1);
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#quote-sheet')).toBeVisible();
  await expect(page.locator('#quote-sheet')).toContainText('COT-000001');
  await page.emulateMedia({ media: 'screen' });
});

test('the printout is offered for a saved sale, and withheld otherwise', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  // S9: before the folio exists the action is disabled whatever the draft says.
  await expect(page.locator('#print-quote')).toBeDisabled();
  await save(page, 'COT-000001');
  await expect(page.locator('#print-quote')).toBeEnabled();

  // A quotation with an error has no numbers to print, so the action is not offered.
  await page.locator('#grams').fill('-5');
  await expect(page.locator('#form-error')).toBeVisible();
  await expect(page.locator('#print-quote')).toBeDisabled();
  await page.locator('#grams').fill('74');
  await expect(page.locator('#print-quote')).toBeEnabled();

  // Internal use and gifts have no sale price at all: the client sheet is not offered, and the
  // reason is stated instead of printing an empty or misleading figure.
  for (const purpose of ['internal', 'gift']) {
    await page.locator('#purpose').selectOption(purpose);
    await expect(page.locator('#print-quote')).toBeDisabled();
    await expect(page.locator('#print-note')).toBeVisible();
    await expect(page.locator('#print-note')).toContainText('precio de venta');
  }
  await page.locator('#purpose').selectOption('sale');
  await expect(page.locator('#print-quote')).toBeEnabled();
  await expect(page.locator('#print-note')).toBeHidden();
});
