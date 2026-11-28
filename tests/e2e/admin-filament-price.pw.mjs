import { signedInTest as test, expect, remoteForPage } from './supabase-fixture.mjs';

// An administrator maintains the catalogue and needs the purchase price of the spool while
// quoting. A member quotes without learning what the filament cost the business.
//
// This hides the price from the screen; it does not protect it. The browser already receives
// `purchasePrice` for every spool, because the material cost is computed client-side.
const info = page => page.locator('#spool-info');

async function ready(page) {
  await expect(info(page)).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}

test('an administrator sees the spool price per kilogram and per gram', async ({ page }) => {
  remoteForPage(page).role = 'admin';
  await page.goto('/');
  await ready(page);
  // The fixture spool is PETG at 21.900 CLP for 1.000 g.
  await expect(info(page)).toContainText('$21.900/kg');
  await expect(info(page)).toContainText('$21,90/g');
  // The spool's own description stays: the price is added, never substituted.
  await expect(info(page)).toContainText('PETG');
});

test('a member never sees the filament price', async ({ page }) => {
  await page.goto('/');
  await ready(page);
  await expect(info(page)).toContainText('PETG');
  await expect(info(page)).not.toContainText('/kg');
  await expect(info(page)).not.toContainText('21.900');
  // The quotation itself is unchanged: the member still gets the material cost.
  await expect(page.locator('#result-content')).toContainText('Material');
});

test('the price follows the selection and normalises a spool of another weight', async ({ page }) => {
  const remote = remoteForPage(page);
  remote.role = 'admin';
  // 18.000 CLP for 750 g is 24.000 CLP per kilogram, not 18.000.
  remote.profiles.push({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', owner_id: remote.user.id,
    name: 'PLA media bobina', material: 'PLA', brand: 'Prueba', purchase_price: 18000,
    net_weight_grams: 750, revision: 1, created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z' });
  await page.goto('/');
  await ready(page);
  await expect(info(page)).toContainText('$21.900/kg');

  // `#spoolId` is replaced by the brand picker and is not interactable; drive the picker.
  await page.locator('.calculator-spool-picker .spool-picker-trigger').click();
  await page.locator('#calculator-spool-picker-list [role="option"][data-id="profile:dddddddd-dddd-4ddd-8ddd-dddddddddddd"]').click();
  await expect(info(page)).toContainText('$24.000/kg');
  await expect(info(page)).toContainText('$24,00/g');
});
