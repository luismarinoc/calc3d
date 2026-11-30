import { test, expect, signIn } from './supabase-fixture.mjs';

// The dialog is mounted inside the calculator's form, where `src/styles.css` styles every `label`
// as a vertical stack. A facet row is a label, so it inherits whatever the dialog does not override.
// These assertions pin the facet row as a single horizontal line with its count fully visible.
const profile = (id, brand, name, material, owner_id) => ({ id, owner_id, brand, name, material,
  purchase_price: 12000, net_weight_grams: 1000, revision: 1,
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' });
const brand = (owner_id, id, name, color, aliases) => ({ id, owner_id, name, color, aliases,
  normalized_name: aliases[0], revision: 1, quotable: true,
  created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z' });

async function openDialog(page, remote) {
  remote.brands = [brand(remote.user.id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BAMBU LAB', '#6EDB73', ['bambu lab']),
    brand(remote.user.id, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ESUN', '#A78BFA', ['esun'])];
  remote.profiles = [
    profile('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BAMBU LAB', 'Filamento PLA 1kg', 'PLA', remote.user.id),
    profile('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ESUN', 'Filamento ABS+ Blanco 1kg', 'ABS', remote.user.id)];
  await signIn(page);
  await page.goto('/');
  const trigger = page.locator('.calculator-spool-picker .spool-picker-trigger');
  await expect(trigger).toBeVisible({ timeout: 5000 });
  await trigger.click();
  return page.locator('.calculator-spool-picker dialog.filament-dialog');
}

/** A catalogue big enough that how many rows fit on one screen actually matters. */
async function openBigDialog(page, remote) {
  remote.brands = [brand(remote.user.id, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'BAMBU LAB', '#15A61C', ['bambu lab']),
    brand(remote.user.id, 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'ESUN', '#6633FF', ['esun'])];
  const materials = ['PLA', 'ABS', 'PETG', 'ASA'];
  remote.profiles = Array.from({ length: 40 }, (_unused, index) => profile(
    `cccccccc-cccc-4ccc-8ccc-${String(index).padStart(12, '0')}`,
    index % 2 ? 'ESUN' : 'BAMBU LAB',
    `Filamento ${materials[index % 4]} número ${index} de un kilo`,
    materials[index % 4], remote.user.id));
  await signIn(page);
  await page.goto('/');
  const trigger = page.locator('.calculator-spool-picker .spool-picker-trigger');
  await expect(trigger).toBeVisible({ timeout: 5000 });
  await trigger.click();
  return page.locator('.calculator-spool-picker dialog.filament-dialog');
}

test('a result row is one line on every screen', async ({ page, remote }) => {
  const dialog = await openBigDialog(page, remote);
  const row = dialog.locator('.filament-dialog-row').first();
  await expect(row).toBeVisible();

  // One line: the name and its facts share a vertical centre instead of stacking.
  const name = row.locator('.filament-dialog-name');
  const meta = row.locator('.filament-dialog-meta');
  const [nameBox, metaBox] = [await name.boundingBox(), await meta.boundingBox()];
  const centre = (b) => b.y + b.height / 2;
  expect(Math.abs(centre(nameBox) - centre(metaBox))).toBeLessThanOrEqual(4);

  // The separator the canonical label needs is visible now that both parts share the line.
  await expect(row.locator('.filament-dialog-sep')).toBeVisible();

  // A single line keeps the row short wherever it is read, phone included.
  expect((await row.boundingBox()).height).toBeLessThanOrEqual(48);
});

// How many rows fit is a property of the screen, so the count is pinned where the screen is known.
test('a laptop screen shows at least twelve filaments at once', async ({ page, remote }, info) => {
  test.skip(info.project.name !== 'chromium-desktop', 'the twelve-row budget is stated for 1280x800');
  const dialog = await openBigDialog(page, remote);
  const row = dialog.locator('.filament-dialog-row').first();
  await expect(row).toBeVisible();
  const list = await dialog.locator('.filament-dialog-results').boundingBox();
  const rowBox = await row.boundingBox();
  expect(Math.floor(list.height / rowBox.height)).toBeGreaterThanOrEqual(12);
});

test('a facet row reads as one horizontal line: box, name and count side by side', async ({ page, remote }) => {
  const dialog = await openDialog(page, remote);
  const row = dialog.locator('.filament-dialog-option').first();
  await expect(row).toBeVisible();

  // The app's `label { flex-direction: column }` must not reach the facet rows.
  await expect(row).toHaveCSS('flex-direction', 'row');

  // Same line means the checkbox and the name share a vertical centre, not stacked boxes.
  const box = row.locator('input[type="checkbox"]');
  const name = row.locator('.filament-dialog-option-label');
  const [boxBox, nameBox] = [await box.boundingBox(), await name.boundingBox()];
  const centre = (b) => b.y + b.height / 2;
  expect(Math.abs(centre(boxBox) - centre(nameBox))).toBeLessThanOrEqual(4);
  expect(nameBox.x).toBeGreaterThan(boxBox.x + boxBox.width - 1);
});

test('every facet count stays inside the facet column instead of being clipped', async ({ page, remote }) => {
  const dialog = await openDialog(page, remote);
  const facets = dialog.locator('.filament-dialog-facets');
  await expect(facets).toBeVisible();
  const column = await facets.boundingBox();

  const counts = dialog.locator('.filament-dialog-n');
  const total = await counts.count();
  expect(total).toBeGreaterThan(0);
  for (let i = 0; i < total; i += 1) {
    const cell = await counts.nth(i).boundingBox();
    const right = cell.x + cell.width;
    // A clipped count sticks out past the column's own right edge.
    expect(right).toBeLessThanOrEqual(column.x + column.width + 0.5);
    expect(cell.x).toBeGreaterThanOrEqual(column.x - 0.5);
  }
});
