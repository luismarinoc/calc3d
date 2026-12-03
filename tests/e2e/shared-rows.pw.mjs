import { signedInTest as test, expect } from './supabase-fixture.mjs';

const rows = [
  [['title'], ['hours', 'minutes'], ['multiplierPreset']],
  [['purpose'], ['printerProfile'], []],
  [['spoolId'], ['errorPercent'], ['discountType', 'discountValue']],
  [['grams'], ['extraProductionCost'], ['surchargeType', 'surchargeValue']],
];

// Rows shared across three columns no longer exist. The alignment the workbench
// still owes is inside each section: paired controls share a top, a height and a
// width, their captions share a bottom, and every control keeps its touch size.
const pairedRows = [['hours', 'minutes'], ['discountType', 'discountValue'], ['surchargeType', 'surchargeValue']];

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

async function geometry(page) {
  const box = async id => page.locator(id === 'spoolId' ? '.calculator-spool-picker .spool-picker-trigger' : `#${id}`).boundingBox();
  for (const group of rows) {
    const boxes = (await Promise.all(group.flat().map(box)));
    for (const control of boxes) expect(control.height, `${group.flat().join(', ')} touch height`).toBeGreaterThanOrEqual(44);
  }
  const measures = await page.evaluate(ids => Object.fromEntries(ids.map(id => {
    const control = document.getElementById(id);
    const label = document.querySelector(`label[for="${id}"]`);
    const caption = document.createRange();
    caption.selectNodeContents(label.firstChild);
    const rect = control.getBoundingClientRect();
    const pair = label.closest('.row-pair');
    return [id, { top: rect.top, left: rect.left, height: rect.height, width: rect.width, captionBottom: caption.getBoundingClientRect().bottom, pair: pair ? pair.className : null }];
  })), pairedRows.flat());
  console.log('row pair geometry', measures);
  for (const [first, second] of pairedRows) {
    const a = measures[first];
    const b = measures[second];
    expect(a.pair, `${first} inside a row pair`).toBeTruthy();
    expect(b.pair, `${first}/${second} share one row pair`).toBe(a.pair);
    expect(Math.abs(a.top - b.top), `${first}/${second} control tops`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.height - b.height), `${first}/${second} control heights`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.width - b.width), `${first}/${second} equal widths`).toBeLessThanOrEqual(1);
    expect(Math.abs(a.captionBottom - b.captionBottom), `${first}/${second} caption bottoms`).toBeLessThanOrEqual(1);
    expect(b.left, `${first}/${second} second control to the right`).toBeGreaterThan(a.left + a.width);
  }
  // S10: the client disclosure no longer rides the Propósito row. It closes the form, so
  // Propósito now has that half-row to itself and nothing beside it to share a bottom with.
  expect(await page.locator('#quote-form .form-close #client-details').count(), 'client details close the form').toBe(1);
  expect(await page.locator('.purpose-pair #client-details').count(), 'client details out of the purpose pair').toBe(0);
  const [a, b, c] = await Promise.all(['#title', '.time-pair', '#multiplierPreset'].map(selector => page.locator(selector).boundingBox()));
  // Equal widths across those three blocks were the retired three-column layout: the
  // dense grid sizes a control to what its own value needs, so the job name is wide and
  // the sale multiplier, which only has to show "x2", is narrow. The shared left edge
  // and the downward stacking below are what that requirement leaves standing.
  // Full-width rows of stacked sections share one left edge and stack downwards.
  expect(Math.abs(b.x - a.x), 'section bodies share a left edge').toBeLessThanOrEqual(1);
  expect(Math.abs(c.x - a.x), 'section bodies share a left edge').toBeLessThanOrEqual(1);
  expect(b.y).toBeGreaterThan(a.y + a.height);
  expect(c.y).toBeGreaterThan(b.y + b.height);
  // Second density pass: 01 Trabajo is one row, 06 Precio de venta is two, and the two
  // closing actions share a row instead of spanning the form one above the other.
  const [purposeControl, discount, surcharge, save, print] = await Promise.all(
    ['#purpose', '#discountType', '#surchargeType', '#save', '#print-quote']
      .map(selector => page.locator(selector).boundingBox()));
  expect(Math.abs(purposeControl.y - a.y), 'Trabajo on one row: purpose shares the job name row').toBeLessThanOrEqual(1);
  // Three tracks against the six of a half-width block, at every width the dense grid
  // runs on; the absolute cap is stated at the 1280px reference viewport.
  expect(c.width, 'sale multiplier is narrow').toBeLessThan(b.width * 0.55);
  if (page.viewportSize().width === 1280) expect(c.width, 'sale multiplier under 200px at 1280').toBeLessThan(200);
  expect(c.width, 'sale multiplier touch width').toBeGreaterThanOrEqual(44);
  expect(Math.abs(discount.y - c.y), 'discount pair shares the multiplier row').toBeLessThanOrEqual(1);
  expect(discount.x, 'discount pair right of the multiplier').toBeGreaterThanOrEqual(c.x + c.width);
  expect(surcharge.y, 'surcharge pair leads the second sale row').toBeGreaterThanOrEqual(discount.y + discount.height);
  expect(Math.abs(save.y - print.y), 'closing actions share a row').toBeLessThanOrEqual(1);
  expect(print.x, 'PDF action right of Guardar').toBeGreaterThanOrEqual(save.x + save.width);
  for (const action of [save, print]) expect(action.height, 'closing action touch height').toBeGreaterThanOrEqual(44);
  // Narrowing a select may not hide the copy it offers: no option may be clipped.
  const optionFit = await page.evaluate(ids => ids.map((id) => {
    const select = document.getElementById(id);
    const style = getComputedStyle(select);
    const context = document.createElement('canvas').getContext('2d');
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const widest = Math.max(...[...select.options].map(option => context.measureText(option.textContent).width));
    const box = select.getBoundingClientRect();
    const inner = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    return { id, widest, inner, width: box.width };
  }), ['purpose', 'multiplierPreset', 'discountType', 'surchargeType']);
  console.log('select option fit', optionFit);
  for (const { id, widest, inner } of optionFit) {
    expect(inner, `${id} shows its longest option unclipped`).toBeGreaterThanOrEqual(widest);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
}

// Required cost blocks, in the order the workbench stacks them. Later work units
// insert further numbered sections between them, so the order is asserted as a
// relative document order plus consecutive numbering from 01, with Trabajo first
// and Precio de venta last.
const sectionOrder = ['Trabajo', 'Material', 'Producción', 'Precio de venta'];

test('sections stack as workbench rows with a consistent label column at wide widths', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop');
  const stylesheets = [];
  page.on('response', (response) => {
    if (response.url().endsWith('/src/styles.css')) stylesheets.push(response.status());
  });
  await page.goto('/');
  // Document order of the numbered sections, read from the live DOM.
  const labels = await page.locator('#quote-form > section .section-head h2').allInnerTexts();
  const numbers = await page.locator('#quote-form > section .section-head > span:first-child').allInnerTexts();
  expect(labels.filter(label => sectionOrder.includes(label)), 'required sections in document order').toEqual(sectionOrder);
  expect(numbers, 'sections numbered consecutively from 01').toEqual(labels.map((_, index) => String(index + 1).padStart(2, '0')));
  expect(labels[0]).toBe('Trabajo');
  expect(labels.at(-1)).toBe('Precio de venta');
  for (const width of [1280, 1440, 1575]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 900 });
    const blocks = [];
    for (const [index, label] of labels.entries()) {
      const section = page.locator('#quote-form > section').nth(index);
      const [frame, head, body] = await Promise.all([
        section.boundingBox(),
        section.locator('.section-head').boundingBox(),
        section.locator('.section-body').boundingBox(),
      ]);
      blocks.push({ label, frame, head, body });
    }
    const [work, title, purpose, material, spool, bobina, discount] = await Promise.all([
      '#work-heading', '#title', '#purpose', '#material-heading', '.calculator-spool-picker .spool-picker-trigger', 'label[for="spoolId"]', '#discountType',
    ].map((selector) => page.locator(selector).boundingBox()));
    console.log(`${width}px workbench sections`, { blocks, work, title, purpose, material, spool, discount, stylesheets });
    await page.screenshot({ path: info.outputPath(`material-${width}.png`), fullPage: true });
    for (const [index, block] of blocks.entries()) {
      // Label column to the left of the controls, with one shared left edge.
      expect(block.head.x + block.head.width, `${width}px ${block.label} head left of body`).toBeLessThanOrEqual(block.body.x);
      expect(Math.abs(block.head.x - blocks[0].head.x), `${width}px ${block.label} head column`).toBeLessThanOrEqual(1);
      expect(Math.abs(block.body.x - blocks[0].body.x), `${width}px ${block.label} body column`).toBeLessThanOrEqual(1);
      if (!index) continue;
      // Visual order: each section starts strictly below the previous one ends.
      expect(block.frame.y, `${width}px ${block.label} below ${blocks[index - 1].label}`)
        .toBeGreaterThanOrEqual(blocks[index - 1].frame.y + blocks[index - 1].frame.height);
    }
    expect(Math.abs(spool.x - title.x), `${width}px bobina in the controls column`).toBeLessThanOrEqual(2);
    // The Bobina caption no longer shares a left edge with Propósito: Trabajo fits on one
    // row, so Propósito starts mid-row beside the job name instead of leading track one.
    // `#title` above still pins the controls column, which is what that check guarded.
    expect(Math.abs(bobina.x - title.x), `${width}px bobina caption in the controls column`).toBeLessThanOrEqual(2);
    expect(material.y).toBeGreaterThan(work.y + work.height);
    expect(material.y).toBeGreaterThan(purpose.y + purpose.height);
    expect(spool.x, `${width}px bobina right of the Material label`).toBeGreaterThanOrEqual(material.x + material.width);
    expect(spool.y + spool.height, `${width}px bobina above the adjustments`).toBeLessThanOrEqual(discount.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  expect(stylesheets).toContain(200);
});

test('each visible desktop caption hugs its own control', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop');
  await page.goto('/');
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 900 });
    for (const id of rows.flat(2)) {
      const gap = await page.locator(`label[for="${id}"]`).evaluate((label, controlId) => {
        const text = label.firstChild;
        const range = document.createRange();
        range.selectNodeContents(text);
        const control = controlId === 'spoolId' ? document.querySelector('.calculator-spool-picker .spool-picker-trigger') : document.getElementById(controlId);
        return control.getBoundingClientRect().top - range.getBoundingClientRect().bottom;
      }, id);
      expect(gap, `${width}px ${id} caption-to-control gap`).toBeGreaterThanOrEqual(4);
      expect(gap, `${width}px ${id} caption-to-control gap`).toBeLessThanOrEqual(8);
    }
  }
});

test('paired controls inside a section align their tops, sizes and captions', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop');
  await page.goto('/');
  // Avoid measuring one control before and another after authenticated data mounts.
  await expect(page.locator('#spoolId option')).toHaveCount(1);
  await geometry(page);
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 900 });
    await geometry(page);
    for (const id of ['extraProductionCost', 'save']) {
      // Centred rather than minimally scrolled: the form is taller since Material grew its
      // filament rows, and a minimal scroll can leave a fractional sliver of a control
      // outside the viewport. The requirement is unchanged: each control must be brought
      // entirely into view.
      // Instant, because `src/styles.css` sets `html { scroll-behavior: smooth }`: a centred
      // smooth scroll is still animating when this returns, and the animation then undoes
      // the instant `window.scrollTo` that `summaryStaysVisible` relies on, leaving `scrollY`
      // parked away from its target. The same instant centring `spool-order.pw.mjs` uses.
      await page.locator(`#${id}`).evaluate((element) => element.scrollIntoView({ behavior: 'instant', block: 'center' }));
      await expect(page.locator(`#${id}`)).toBeInViewport({ ratio: 1 });
    }
    await summaryStaysVisible(page);
    await page.screenshot({ path: info.outputPath(`shared-${width}.png`) });
  }
  // The narrowed blocks must also survive the two widths where the grid collapses:
  // six tracks on a tablet and one on a phone, neither overflowing sideways.
  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const [save, print] = await Promise.all(['#save', '#print-quote'].map(selector => page.locator(selector).boundingBox()));
    for (const [name, action] of [['Guardar', save], ['PDF', print]]) {
      expect(action.x, `${width}px ${name} left`).toBeGreaterThanOrEqual(0);
      expect(action.x + action.width, `${width}px ${name} right`).toBeLessThanOrEqual(width);
      expect(action.height, `${width}px ${name} touch height`).toBeGreaterThanOrEqual(44);
    }
    if (width <= 600) expect(print.y, `${width}px actions stack again`).toBeGreaterThanOrEqual(save.y + save.height);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px no horizontal overflow`).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('#multiplierPreset').selectOption('custom');
  await expect(page.locator('#customMultiplier')).toBeVisible();
  await page.locator('#discountType').scrollIntoViewIfNeeded();
  await expect(page.locator('#discountType')).toBeInViewport();
  await page.locator('#client-toggle').click();
  await expect(page.locator('#client-name')).toBeVisible();
  await expect(page.locator('#client-toggle')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#purpose').selectOption('gift');
  await expect(page.locator('#commercial')).toHaveAttribute('disabled', '');
  await expect(page.locator('#multiplierPreset')).toBeDisabled();
  await expect(page.locator('#discountType')).toBeDisabled();
  await expect(page.locator('#save')).toBeVisible();
});

// S10, the owner's words: «Necesito que los datos del cliente queden en la columna donde se
// está haciendo el cálculo … Puede estar en la parte de abajo donde está dando el cálculo, ya
// que eso es un dato que solo es opcional.» Inside `.purpose-pair` the three fields stacked in
// a half column and pushed the Trabajo row down; at the close of the form they cannot.
test('the client details close the form in one row and never distort Trabajo', async ({ page }, info) => {
  test.skip(info.project.name !== 'chromium-desktop');
  await page.goto('/');
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('#spoolId option')).toHaveCount(1);
  const box = selector => page.locator(selector).boundingBox();
  const toggle = page.locator('#client-toggle');
  expect(await page.locator('#quote-form .form-close #client-details').count(), 'client details close the form').toBe(1);
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toHaveAttribute('aria-controls', 'client-fields');
  for (const id of ['client-name', 'client-phone', 'client-email']) {
    expect(await page.locator(`label[for="${id}"]`).count(), `${id} label association`).toBe(1);
  }

  // Showing the optional fields may not move Propósito nor change the Trabajo row's height.
  // Measured in document coordinates: clicking the disclosure at the foot of the form scrolls
  // the page, which would move every viewport-relative top by the scroll alone.
  const work = page.locator('#quote-form > section').first();
  const placed = locator => locator.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return { y: rect.top + window.scrollY, height: rect.height };
  });
  const before = { purpose: await placed(page.locator('#purpose')), work: await placed(work) };
  await toggle.click();
  await expect(page.locator('#client-name')).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  const after = { purpose: await placed(page.locator('#purpose')), work: await placed(work) };
  expect(Math.abs(after.purpose.y - before.purpose.y), 'purpose stays put').toBeLessThanOrEqual(1);
  expect(Math.abs(after.purpose.height - before.purpose.height), 'purpose keeps its height').toBeLessThanOrEqual(1);
  expect(Math.abs(after.work.height - before.work.height), 'Trabajo keeps its height').toBeLessThanOrEqual(1);

  // One row of three columns at 1280, in document order, after the last cost section and
  // before the two closing actions.
  const [name, phone, email, save, print] = await Promise.all(
    ['#client-name', '#client-phone', '#client-email', '#save', '#print-quote'].map(box));
  expect(Math.abs(name.y - phone.y), 'client fields share one row').toBeLessThanOrEqual(1);
  expect(Math.abs(name.y - email.y), 'client fields share one row').toBeLessThanOrEqual(1);
  expect(phone.x, 'teléfono right of cliente').toBeGreaterThanOrEqual(name.x + name.width);
  expect(email.x, 'correo right of teléfono').toBeGreaterThanOrEqual(phone.x + phone.width);
  for (const [id, field] of [['client-name', name], ['client-phone', phone], ['client-email', email]]) {
    expect(field.height, `${id} touch height`).toBeGreaterThanOrEqual(44);
  }
  const lastSection = await page.locator('#quote-form > section').last().boundingBox();
  expect(name.y, 'client fields below the last cost section').toBeGreaterThanOrEqual(lastSection.y + lastSection.height);
  expect(save.y, 'Guardar below the client fields').toBeGreaterThanOrEqual(name.y + name.height);
  expect(Math.abs(save.y - print.y), 'closing actions still share a row').toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth), '1280px no horizontal overflow').toBeLessThanOrEqual(1280);

  // The row collapses as the rest of the grid does, without overflowing sideways.
  for (const width of [1080, 768, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const fields = await Promise.all(['#client-name', '#client-phone', '#client-email'].map(box));
    for (const [index, field] of fields.entries()) {
      expect(field.x, `${width}px client field ${index} left`).toBeGreaterThanOrEqual(0);
      expect(field.x + field.width, `${width}px client field ${index} right`).toBeLessThanOrEqual(width);
      expect(field.height, `${width}px client field ${index} touch height`).toBeGreaterThanOrEqual(44);
    }
    if (width === 390) {
      expect(fields[1].y, '390px client fields stack').toBeGreaterThanOrEqual(fields[0].y + fields[0].height);
      expect(fields[2].y, '390px client fields stack').toBeGreaterThanOrEqual(fields[1].y + fields[1].height);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}px no horizontal overflow`).toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath(`client-close-${width}.png`), fullPage: true });
  }
});

test('responsive layout keeps every field reachable without horizontal overflow', async ({ page }, info) => {
  test.skip(info.project.name === 'chromium-desktop');
  await page.goto('/');
  // The mobile result card grows above the form when authenticated data arrives.
  // Scroll the final layout, not the empty loading state.
  await expect(page.locator('#result-content')).not.toBeEmpty();
  for (const id of ['title', 'spoolId', 'grams', 'hours', 'extraProductionCost', 'multiplierPreset', 'save']) {
    const control = page.locator(id === 'spoolId' ? '.calculator-spool-picker .spool-picker-trigger' : `#${id}`);
    await expect(control).toBeVisible();
    await control.scrollIntoViewIfNeeded();
    await expect(control).toBeInViewport();
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  await page.screenshot({ path: info.outputPath(`shared-${info.project.name}.png`), fullPage: true });
});
