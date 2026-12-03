import { signedInTest as test, expect, remoteQuotes, setQuoteProfilePrice } from './supabase-fixture.mjs';

const stored = async page => { const rows = await remoteQuotes(page); return rows.length ? JSON.stringify(rows) : null; };
import { setPrinterCosts } from './printer-fixtures.mjs';
const primary = ['title', 'purpose', 'spoolId', 'grams', 'hours', 'minutes', 'printerProfile', 'errorPercent', 'multiplierPreset', 'discountType', 'discountValue', 'surchargeType', 'surchargeValue', 'save'];
const reference = { grams: '294', hours: '11', minutes: '0', errorPercent: '5' };

// Kept from main: admission paints the catalogue asynchronously, so nothing may be
// measured or typed before it has settled.
async function waitForCatalog(page) {
  await expect(page.locator('#spoolId option')).toHaveCount(1);
  await expect(page.locator('.account-nav')).toBeVisible();
}

// The control grid is dense: a short numeric field takes the width its value needs
// instead of the whole section body, so `#quote-form` has a height budget again and
// the named numeric fields share one row. The summary panel must still stay inside
// the viewport at 1280x800 with the form scrolled to the bottom.
const denseRow = ['hours', 'minutes', 'errorPercent', 'extraProductionCost'];
const narrowControls = ['grams', 'hours', 'minutes', 'errorPercent', 'extraProductionCost', 'customerSupportMinutes'];
// At 1280x800 twelve tracks over the 744px body make a 3-track field ~177px wide. A
// control holding a percentage or a CLP amount never needs 260px.
const narrowControlBudget = 260;
// The one-field-per-row form measured ~1900px. Sharing rows has to buy back a third
// of that, otherwise the scroll the request is about is still there. Second pass: the
// dense grid left 1219.88px, and three more lines come out of it -- Trabajo collapses
// to one row, Precio de venta to two, and the two closing actions share one row -- so
// the budget tightens to a form that stays near a single 1050px screen of controls.
// Headroom over the ~1020px macOS measurement: CI resolves wider system fonts, so
// several captions take two lines there and the form grows about 30px. The budget
// still pins the reduction that matters -- the form was 1625px before this layout.
const formHeightBudget = 1100;

/** At 1280x800 the short numeric fields share a row and none of them is overwide. */
async function denseNumericGrid(page) {
  const boxes = {};
  for (const id of [...new Set([...denseRow, ...narrowControls])]) boxes[id] = await page.locator(`#${id}`).boundingBox();
  const form = await page.locator('#quote-form').boundingBox();
  console.log('dense grid geometry', { formHeight: form.height, boxes });
  const [anchor, ...rest] = denseRow;
  for (const id of rest) {
    expect(Math.abs(boxes[id].y - boxes[anchor].y), `${id} shares the ${anchor} row`).toBeLessThanOrEqual(1);
  }
  for (const id of narrowControls) {
    expect(boxes[id].width, `${id} is not overwide`).toBeLessThan(narrowControlBudget);
    expect(boxes[id].width, `${id} touch width`).toBeGreaterThanOrEqual(44);
  }
  expect(form.height, 'quote form height budget').toBeLessThan(formHeightBudget);
}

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

async function bounds(page, ids, reachable) {
  const size = page.viewportSize();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
  for (const id of ids) {
    const locator = page.locator(id === 'spoolId' ? '.calculator-spool-picker .spool-picker-trigger' : `#${id}`);
    await expect(locator).toBeVisible();
    // The form scrolls, so every control must be reachable and then land fully
    // inside the viewport, never clipped by the sticky label or summary columns.
    if (reachable) await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    expect(box.width, `${id} width`).toBeGreaterThanOrEqual(44);
    expect(box.height, `${id} height`).toBeGreaterThanOrEqual(44);
    if (reachable) {
      expect(box.x, `${id} left`).toBeGreaterThanOrEqual(0);
      expect(box.y, `${id} top`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${id} right`).toBeLessThanOrEqual(size.width);
      expect(box.y + box.height, `${id} bottom`).toBeLessThanOrEqual(size.height);
      await expect(locator, `${id} in viewport`).toBeInViewport({ ratio: 1 });
    }
  }
  if (reachable) {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => scrollY === 0);
  }
}

test('desktop complete draft keeps the summary visible with reference results and no automatic persistence', async ({ page }, info) => {
  await page.goto('/');
  await waitForCatalog(page);
  if (info.project.name === 'chromium-desktop') {
    const dimensions = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, width: document.documentElement.scrollWidth }));
    console.log('desktop initial dimensions', dimensions);
    expect(dimensions.width).toBeLessThanOrEqual(1280);
    await denseNumericGrid(page);
    await bounds(page, primary, true);
    await summaryStaysVisible(page);
    await page.screenshot({ path: info.outputPath('compact-desktop-1280x800.png') });
  } else {
    await bounds(page, primary, false);
    await bounds(page, ['extraProductionCost'], false);
    await page.locator('#multiplierPreset').selectOption('custom');
    await bounds(page, ['customMultiplier'], false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
    if (info.project.name === 'webkit-phone') await page.screenshot({ path: info.outputPath('compact-phone.png'), fullPage: true });
  }
  await setPrinterCosts(page, { watts: 130, electricityPricePerKwh: 230 });
  await setQuoteProfilePrice(page, 22000);
  for (const [id, value] of Object.entries(reference)) await page.locator(`#${id}`).fill(value);
  await page.locator('#multiplierPreset').selectOption('2');
  await expect(page.locator('#result-content')).toContainText('7.725');
  await expect(page.locator('#result-content')).toContainText('15.450');
  expect(await stored(page)).toBeNull();
});

test('tabs use keyboard navigation and save/open-copy never writes on navigation or edits', async ({ page }) => {
  await page.goto('/');
  const calculator = page.getByRole('tab', { name: 'Calculadora' });
  const history = page.getByRole('tab', { name: 'Historial' });
  await expect(calculator).toHaveAttribute('aria-selected', 'true');
  await expect(calculator).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('tabpanel', { name: 'Calculadora' })).toBeVisible();
  await history.click();
  await expect(history).toHaveAttribute('aria-selected', 'true');
  await expect(calculator).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('tabpanel', { name: 'Historial' })).toBeVisible();
  await expect(page.getByRole('tabpanel', { name: 'Calculadora' })).toBeHidden();
  expect(await stored(page)).toBeNull();
  await history.press('Home');
  await expect(calculator).toBeFocused();
  await calculator.press('End');
  await expect(history).toBeFocused();
  await history.press('ArrowRight');
  await expect(calculator).toBeFocused();
  await calculator.press('ArrowLeft');
  await expect(history).toBeFocused();
  await calculator.click();
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText('guardado en tu cuenta');
  const snapshot = await stored(page);
  expect(JSON.parse(snapshot)).toHaveLength(1);
  await history.click();
  await expect(page.locator('.history-item')).toHaveCount(1);
  expect(await stored(page)).toBe(snapshot);
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(calculator).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#feedback')).toContainText('Copia abierta');
  await page.locator('#grams').fill('100');
  expect(await stored(page)).toBe(snapshot);
  await history.click();
  expect(await stored(page)).toBe(snapshot);
});

const pairedRows = [['hours', 'minutes'], ['discountType', 'discountValue'], ['surchargeType', 'surchargeValue']];
const singleRows = ['grams', 'extraProductionCost'];

// Controls share rows again, now inside one section instead of across three form
// columns. What the layout still owes is alignment inside each .row-pair and every
// caption hugging its own control with the same gap window.
async function alignedPairedRows(page) {
  const positions = await page.evaluate(ids => Object.fromEntries(ids.map(id => {
    const control = document.getElementById(id);
    const label = document.querySelector(`label[for="${id}"]`);
    const caption = document.createRange();
    caption.selectNodeContents(label.firstChild);
    const box = control.getBoundingClientRect();
    const pair = label.closest('.row-pair');
    return [id, { inputTop: box.top, inputHeight: box.height, inputWidth: box.width, captionBottom: caption.getBoundingClientRect().bottom, pair: pair ? pair.className : null }];
  })), [...pairedRows.flat(), ...singleRows]);
  console.log('paired row alignment', positions);
  for (const [first, second] of pairedRows) {
    const a = positions[first];
    const b = positions[second];
    expect(a.pair, `${first} inside a row pair`).toBeTruthy();
    expect(b.pair, `${first}/${second} share one row pair`).toBe(a.pair);
    expect(Math.abs(a.inputTop - b.inputTop), `${second} input top vs ${first}`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.inputHeight - b.inputHeight), `${second} input height vs ${first}`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.inputWidth - b.inputWidth), `${second} input width vs ${first}`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.captionBottom - b.captionBottom), `${second} caption baseline vs ${first}`).toBeLessThanOrEqual(1);
  }
  for (const id of [...pairedRows.flat(), ...singleRows]) {
    const gap = positions[id].inputTop - positions[id].captionBottom;
    expect(gap, `${id} caption-to-control gap`).toBeGreaterThanOrEqual(4);
    expect(gap, `${id} caption-to-control gap`).toBeLessThanOrEqual(8);
  }
}

test('fields have breathing room and paired controls align', async ({ page }, info) => {
  await page.goto('/');
  await waitForCatalog(page);
  const spacing = await page.locator('.fields').first().evaluate(element => {
    const style = getComputedStyle(element);
    return { row: parseFloat(style.rowGap), column: parseFloat(style.columnGap) };
  });
  expect(spacing.row).toBeGreaterThanOrEqual(10);
  expect(spacing.column).toBeGreaterThanOrEqual(12);
  expect(await page.locator('label[for="hours"]').evaluate(element => parseFloat(getComputedStyle(element).gap))).toBeGreaterThanOrEqual(4);
  const grams = await page.locator('#grams').boundingBox();
  const extras = await page.locator('#extraProductionCost').boundingBox();
  expect(extras.height).toBeGreaterThanOrEqual(44);
  if (info.project.name === 'chromium-desktop') {
    await alignedPairedRows(page);
    await denseNumericGrid(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    // Each section is its own grid: the gap now separates the sticky label
    // column from the controls instead of the three former form columns.
    expect(await page.locator('#quote-form > section').first().evaluate(element => parseFloat(getComputedStyle(element).columnGap))).toBeGreaterThanOrEqual(20);
    await bounds(page, primary, true);
  } else {
    const production = await page.locator('section[aria-labelledby="machine-heading"]').boundingBox();
    const material = await page.locator('#material-heading').boundingBox();
    expect(extras.y + extras.height).toBeLessThanOrEqual(production.y + production.height);
    const width = page.viewportSize().width;
    if (width > 1050) {
      // Landscape iPad is 1080px: it uses the desktop workbench, where every
      // section is one row with its label column left of its controls.
      expect(width).toBe(1080);
      const materialSection = await page.locator('section[aria-labelledby="material-heading"]').boundingBox();
      const head = await page.locator('section[aria-labelledby="material-heading"] .section-head').boundingBox();
      const body = await page.locator('section[aria-labelledby="material-heading"] .section-body').boundingBox();
      expect(head.x + head.width).toBeLessThanOrEqual(body.x);
      expect(materialSection.y + materialSection.height).toBeLessThanOrEqual(production.y);
      await alignedPairedRows(page);
    } else if (width <= 600) {
      // A single-column phone stacks Material before Production; neither section overlaps.
      expect(grams.y + grams.height).toBeLessThanOrEqual(production.y);
    } else {
      // Portrait tablets collapse each section to one column: the heading sits
      // above its own controls and Material stays entirely above Production.
      const materialSection = await page.locator('section[aria-labelledby="material-heading"]').boundingBox();
      expect(materialSection.y + materialSection.height).toBeLessThanOrEqual(production.y);
      expect(Math.abs(materialSection.x - production.x)).toBeLessThanOrEqual(1);
      expect(grams.y).toBeGreaterThanOrEqual(material.y + material.height);
    }
    for (const id of ['extraProductionCost', 'grams']) {
      await page.locator(`#${id}`).scrollIntoViewIfNeeded();
      await expect(page.locator(`#${id}`)).toBeInViewport();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  }
});

test('short desktop height scrolls to all controls rather than clipping', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await page.goto('/');
  await waitForCatalog(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
  await page.locator('#save').scrollIntoViewIfNeeded();
  await expect(page.locator('#save')).toBeInViewport();
  await page.locator('#printerProfile').scrollIntoViewIfNeeded();
  await expect(page.locator('#printerProfile')).toBeInViewport();
  await page.locator('#extraProductionCost').scrollIntoViewIfNeeded();
  await expect(page.locator('#extraProductionCost')).toBeInViewport();
});
