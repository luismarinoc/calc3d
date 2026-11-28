import { signedInTest as test, expect, remoteQuotes } from './supabase-fixture.mjs';

// S6: the quotation can be taken away as a PDF. The browser's own print-to-PDF is used, so
// the printed sheet must be the quotation itself, not a screenshot of the editing page.
async function ready(page) {
  await expect(page.locator('#spool-info')).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}

test('the printed sheet carries the quotation and leaves the editing page behind', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await page.locator('#title').fill('Soporte de escritorio');
  await page.locator('#client-toggle').click();
  await page.locator('#client-name').fill('Ferretería Lo Prado');
  await page.locator('#grams').blur();

  await page.emulateMedia({ media: 'print' });

  // What the sheet must carry: who it is for, what it is, and the numbers.
  await expect(page.locator('#print-header')).toBeVisible();
  await expect(page.locator('#print-header')).toContainText('Soporte de escritorio');
  await expect(page.locator('#print-header')).toContainText('Ferretería Lo Prado');
  await expect(page.locator('.result')).toBeVisible();
  await expect(page.locator('#result-content')).toContainText('Costo total');

  // What it must not: the form, the tabs, the navigation and the actions themselves.
  for (const selector of ['#quote-form', '.tabs', '.topbar', '#save', '#print-quote']) {
    await expect(page.locator(selector), selector).toBeHidden();
  }

  await page.emulateMedia({ media: 'screen' });
  await expect(page.locator('#quote-form')).toBeVisible();
  await expect(page.locator('#print-header')).toBeHidden();
});

test('asking for the printout stores nothing', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  const before = await remoteQuotes(page);
  // Intercept the print dialog: the button must ask the browser, not save a record.
  const asked = await page.evaluate(() => new Promise((resolve) => {
    window.print = () => resolve(true);
    document.querySelector('#print-quote').click();
    setTimeout(() => resolve(false), 1000);
  }));
  expect(asked).toBe(true);
  expect(await remoteQuotes(page)).toEqual(before);
});

test('the printout is offered for a draft but never claims it was saved', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await expect(page.locator('#print-quote')).toBeEnabled();
  // A draft with an error has no numbers to print, so the action is not offered.
  await page.locator('#grams').fill('-5');
  await expect(page.locator('#form-error')).toBeVisible();
  await expect(page.locator('#print-quote')).toBeDisabled();
});
