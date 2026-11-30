import { test, expect, signIn, remoteRows, remoteQuotes } from './supabase-fixture.mjs';

// T4 covers S2 and S5 through the public pages only: the administrator's quoting decision lives in
// `03 / Marcas`, the calculator stops offering the withdrawn spools, and a saved quotation keeps the
// stored spool, the stored cost and the «Bobina no disponible» treatment it already had. S3 stays
// pinned here too: archiving a brand is a different state and keeps its spools quotable.
const stamp = '2026-01-01T00:00:00.000Z';
const brandA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const brandB = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const petgId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const plaId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const otherId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const brandRow = (owner, id, name, overrides = {}) => ({ id, owner_id: owner, name,
  normalized_name: name.toLowerCase(), color: id === brandA ? '#123456' : '#654321',
  aliases: [name.toLowerCase()], revision: 1, archived_at: null, quotable: true,
  created_at: stamp, updated_at: stamp, ...overrides });
const profileRow = (owner, id, name, material, brandId, brand, purchasePrice) => ({ id, owner_id: owner,
  name, material, brand, brand_id: brandId, filament_color: 'Azul', filament_color_hex: '#336699',
  purchase_price: purchasePrice, net_weight_grams: 1000, revision: 1, archived_at: null,
  created_at: stamp, updated_at: stamp });
function seed(remote, { role = 'admin' } = {}) {
  remote.role = role;
  remote.brands = [brandRow(remote.user.id, brandA, 'Prueba'), brandRow(remote.user.id, brandB, 'Otra')];
  remote.profiles = [
    profileRow(remote.user.id, petgId, 'PETG 1 kg', 'PETG', brandA, 'Prueba', 12000),
    profileRow(remote.user.id, plaId, 'PLA 1 kg', 'PLA', brandA, 'Prueba', 18000),
    profileRow(remote.user.id, otherId, 'PLA Otra 1 kg', 'PLA', brandB, 'Otra', 24000),
  ];
  remote.quotes = [];
  remote.number = 0;
}
const marcas = page => page.getByRole('region', { name: 'Marcas' });
const saved = page => marcas(page).getByLabel('Marca guardada');
const switchFor = (page, name) => marcas(page).getByRole('switch', { name: `Disponible para cotizar · ${name}` });
const quotableState = page => marcas(page).locator('#brand-quotable-text');
/** The switch is a field of the brand editor, so the brand has to be the one the editor points at. */
async function toggle(page, name) {
  await saved(page).selectOption({ label: name });
  return switchFor(page, name);
}
const quotableCalls = remote => remote.calls.filter(call => call.pathname.includes('/rpc/calc3d_set_brand_quotable'));
const clp = amount => new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(amount);
const spoolOptions = page => page.locator('#spoolId option').evaluateAll(nodes => nodes.map(node => node.value));
async function settingsReady(page) {
  await expect(page.locator('main')).toHaveJSProperty('inert', false);
  await expect(marcas(page).getByRole('button', { name: 'Guardar marca' })).toBeEnabled();
}
async function calculatorReady(page) {
  await expect(page.locator('#spool-info')).not.toBeEmpty();
  await expect(page.locator('#save')).toBeEnabled();
}
async function pickerIds(page) {
  await page.locator('.calculator-spool-picker .spool-picker-trigger').click();
  await expect(page.locator('#calculator-spool-picker-list')).toBeVisible();
  return page.locator('#calculator-spool-picker-list [role="option"]').evaluateAll(nodes => nodes.map(node => node.dataset.id));
}
/** The treatment a historical copy shows for the stored identities it can no longer price. */
async function openCopy(page) {
  await page.goto('/');
  await calculatorReady(page);
  await page.getByRole('tab', { name: 'Historial' }).click();
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  await expect(page.locator('#feedback')).toContainText('Copia abierta');
  await expect(page.locator('#filamentSpoolId2')).not.toHaveValue('');
  return {
    spoolId: await page.locator('#spoolId').inputValue(),
    extraId: await page.locator('#filamentSpoolId2').inputValue(),
    extraOption: (await page.locator('#filamentSpoolId2 option:checked').textContent()).trim(),
    notice: (await page.locator('#result-content').textContent()).trim(),
  };
}
/** `#spoolId` is the picker's hidden native field, so a selection goes through the picker. */
async function pickSpool(page, id) {
  await page.locator('.calculator-spool-picker .spool-picker-trigger').click();
  await page.locator(`#calculator-spool-picker-list [data-id="${id}"]`).click();
  await expect(page.locator('#spoolId')).toHaveValue(id);
}

test('S1-S2: an administrator withdraws a brand from quoting and restores it, without deleting or editing anything', async ({ page, remote }) => {
  seed(remote);
  await signIn(page, { withProfile: false });
  const before = structuredClone({ profiles: remote.profiles, quotes: remote.quotes });
  await page.goto('/settings.html');
  await settingsReady(page);
  // The quoting decision is a switch per brand, worded as availability, and «Quitar marca» stays
  // its own separate action: the two controls are never the same state.
  await expect(await toggle(page, 'Prueba')).toBeChecked();
  await expect(quotableState(page)).toHaveText('Disponible para cotizar');
  await expect(await toggle(page, 'Otra')).toBeChecked();
  await expect(marcas(page).getByRole('button', { name: 'Quitar marca' })).toBeVisible();
  // The switch sits inside the editor form, beside the brand's own name and colour.
  await expect(marcas(page).locator('#brand-form #brand-quotable')).toHaveCount(1);
  await expect(marcas(page).locator('#brand-quotable-note')).toContainText('Esto no es «Quitar marca»');
  expect(quotableCalls(remote)).toEqual([]);

  await (await toggle(page, 'Prueba')).uncheck();
  await expect(marcas(page).getByRole('status')).toContainText('no disponible para cotizar');
  await expect(switchFor(page, 'Prueba')).not.toBeChecked();
  await expect(quotableState(page)).toHaveText('No disponible para cotizar');
  expect(quotableCalls(remote)).toHaveLength(1);
  expect(quotableCalls(remote)[0].body).toEqual({ brand_id: brandA, quotable: false, expected_revision: 1 });
  const brands = await remoteRows(page, 'brands');
  expect(brands.find(row => row.id === brandA)).toMatchObject({ name: 'Prueba', color: '#123456',
    quotable: false, archived_at: null, revision: 2 });
  expect(brands.find(row => row.id === brandB)).toMatchObject({ quotable: true, revision: 1 });
  // The withdrawn brand stays available for maintenance: this is not the archive.
  await expect(marcas(page).getByLabel('Marca guardada').locator(`option[value="${brandA}"]`)).toHaveCount(1);
  expect(await remoteRows(page, 'spool_profiles')).toEqual(before.profiles);

  await page.goto('/');
  await calculatorReady(page);
  expect(await spoolOptions(page)).toEqual([`profile:${otherId}`]);
  expect(await pickerIds(page)).toEqual([`profile:${otherId}`]);
  await expect(page.locator('#spoolId')).toHaveValue(`profile:${otherId}`);

  await page.goto('/settings.html');
  await settingsReady(page);
  await (await toggle(page, 'Prueba')).check();
  await expect(marcas(page).getByRole('status')).toContainText('Marca «Prueba» disponible para cotizar.');
  expect(quotableCalls(remote)).toHaveLength(2);
  expect(quotableCalls(remote)[1].body).toEqual({ brand_id: brandA, quotable: true, expected_revision: 2 });
  expect((await remoteRows(page, 'brands')).find(row => row.id === brandA)).toMatchObject({ quotable: true, revision: 3 });

  await page.goto('/');
  await calculatorReady(page);
  expect((await spoolOptions(page)).sort()).toEqual([`profile:${petgId}`, `profile:${plaId}`, `profile:${otherId}`].sort());
  expect((await pickerIds(page)).sort()).toEqual([`profile:${petgId}`, `profile:${plaId}`, `profile:${otherId}`].sort());
  expect(await remoteRows(page, 'spool_profiles')).toEqual(before.profiles);
  expect(await remoteQuotes(page)).toEqual(before.quotes);
  expect(remote.number).toBe(0);
});

test('S1: ten or more brands stay bounded, with 44px targets and no horizontal overflow', async ({ page, remote }) => {
  seed(remote);
  remote.brands = Array.from({ length: 12 }, (_unused, index) => brandRow(remote.user.id,
    `bbbbbbbb-bbbb-4bbb-8bbb-${String(index).padStart(12, '0')}`, `Marca ${String(index).padStart(2, '0')}`));
  await signIn(page, { withProfile: false });
  await page.goto('/settings.html');
  await settingsReady(page);
  // Twelve brands no longer mean twelve switches: the editor decides about one brand at a time,
  // so the section stays the same height however long the catalogue's brand list grows.
  await expect(marcas(page).getByRole('switch')).toHaveCount(1);
  await expect(saved(page).locator('option')).toHaveCount(13); // twelve brands plus «Nueva marca»
  const form = marcas(page).locator('#brand-form');
  const metrics = await form.evaluate(node => ({ scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
  const target = await marcas(page).locator('label.brand-quotable').boundingBox();
  expect(target.height).toBeGreaterThanOrEqual(44);
  // The switch reads as one line: the box beside its text, never stacked above it.
  await expect(marcas(page).locator('label.brand-quotable')).toHaveCSS('flex-direction', 'row');
  expect(quotableCalls(remote)).toEqual([]);
});

test('S4: a member is offered no quoting control and the server rejects the write anyway', async ({ page, remote }) => {
  seed(remote, { role: 'member' });
  await signIn(page, { withProfile: false });
  await page.goto('/settings.html');
  await settingsReady(page);
  await expect(marcas(page).locator('label.brand-quotable')).toBeHidden();
  await expect(marcas(page).locator('#brand-quotable-note')).toBeHidden();
  await expect(marcas(page).getByRole('switch')).toHaveCount(0);
  // The member still maintains brand identity; only the quoting decision is withheld.
  await expect(marcas(page).getByLabel('Marca guardada')).toHaveValue(brandA);
  const rejection = await page.evaluate(async brandId => {
    const { client } = await import('/src/auth/browser.mjs');
    const { error } = await client.rpc('calc3d_set_brand_quotable', { brand_id: brandId, quotable: false, expected_revision: 1 });
    return error && { code: error.code, message: error.message };
  }, brandA);
  expect(rejection).toMatchObject({ code: '28000', message: 'Calc3D admin required' });
  expect((await remoteRows(page, 'brands')).find(row => row.id === brandA)).toMatchObject({ quotable: true, revision: 1 });
  // And the member keeps seeing the catalogue the administrator left in place.
  await page.goto('/');
  await calculatorReady(page);
  expect((await spoolOptions(page)).sort()).toEqual([`profile:${petgId}`, `profile:${plaId}`, `profile:${otherId}`].sort());
  expect(await remoteQuotes(page)).toEqual([]);
});

test('S5: a saved quotation of a withdrawn brand opens with its stored spool, its stored cost and the «Bobina no disponible» treatment', async ({ page, remote }) => {
  seed(remote);
  await signIn(page, { withProfile: false });
  await calculatorReady(page);
  await pickSpool(page, `profile:${petgId}`);
  await page.locator('#grams').fill('100');
  await page.locator('#hours').fill('1');
  await page.locator('#minutes').fill('0');
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText('COT-000001');
  const [saved] = await remoteQuotes(page);
  expect(saved.spoolId).toBe(`profile:${petgId}`);
  const snapshot = structuredClone(remote.quotes);

  await page.goto('/settings.html');
  await settingsReady(page);
  await (await toggle(page, 'Prueba')).uncheck();
  await expect(marcas(page).getByRole('status')).toContainText('no disponible para cotizar');
  expect(remote.quotes).toEqual(snapshot);

  await page.goto('/');
  await calculatorReady(page);
  expect(await spoolOptions(page)).toEqual([`profile:${otherId}`]);
  await page.getByRole('tab', { name: 'Historial' }).click();
  await expect(page.locator('#history-list')).toContainText(clp(saved.result.totalCost));
  await page.getByRole('button', { name: 'Abrir copia' }).click();
  // The existing treatment, unchanged: the stored identity stays selected and named explicitly,
  // and the stored cost is the one the copy shows.
  await expect(page.locator('#spoolId')).toHaveValue(`profile:${petgId}`);
  await expect(page.locator(`#spoolId option[value="profile:${petgId}"]`)).toHaveText(`Bobina no disponible · profile:${petgId}`);
  await expect(page.locator('#result-content')).toContainText(clp(saved.result.totalCost));
  expect(remote.quotes).toEqual(snapshot);
  expect(await remoteQuotes(page)).toEqual([saved]);
  expect(remote.number).toBe(1);
});

test('S5: an extra filament row of a withdrawn brand gets exactly the treatment a spool archived out of the catalogue gets', async ({ page, remote }) => {
  seed(remote);
  await signIn(page, { withProfile: false });
  await calculatorReady(page);
  // Row 1 stays on the brand that remains quotable, so only the extra row leaves the catalogue.
  await pickSpool(page, `profile:${otherId}`);
  await page.locator('#grams').fill('100');
  await page.locator('#hours').fill('1');
  await page.locator('#minutes').fill('0');
  await page.locator('#add-filament').click();
  // The extra row chooses from the same search dialog row 1 uses; its native select is hidden.
  await page.locator('#filament-row-2 .spool-picker-trigger').click();
  await page.locator(`#filament-row-2-picker-list [data-id="profile:${plaId}"]`).click();
  await expect(page.locator('#filamentSpoolId2')).toHaveValue(`profile:${plaId}`);
  await page.locator('#filamentGrams2').fill('50');
  await page.locator('#save').click();
  await expect(page.locator('#feedback')).toContainText('COT-000001');
  const [saved] = await remoteQuotes(page);
  expect(saved.form.filamentSpoolId2).toBe(`profile:${plaId}`);
  const snapshot = structuredClone(remote.quotes);

  await page.goto('/settings.html');
  await settingsReady(page);
  await (await toggle(page, 'Prueba')).uncheck();
  await expect(marcas(page).getByRole('status')).toContainText('no disponible para cotizar');
  const withdrawn = await openCopy(page);
  expect(withdrawn).toEqual({ spoolId: `profile:${otherId}`, extraId: `profile:${plaId}`,
    extraOption: `Bobina no disponible · profile:${plaId}`,
    notice: 'Corrige los datos para ver un cálculo actualizado.' });
  expect(remote.quotes).toEqual(snapshot);

  // Same spool, out of the catalogue the way it already leaves it today: archived, brand quotable.
  await page.goto('/settings.html');
  await settingsReady(page);
  await (await toggle(page, 'Prueba')).check();
  await expect(marcas(page).getByRole('status')).toContainText('disponible para cotizar');
  const failure = await page.evaluate(async target => {
    const { client } = await import('/src/auth/browser.mjs');
    const { error } = await client.rpc('calc3d_archive_spool_profile', { profile_id: target.id, expected_revision: target.revision });
    return error?.message ?? null;
  }, { id: plaId, revision: 1 });
  expect(failure).toBeNull();
  const archived = await openCopy(page);
  expect(archived).toEqual(withdrawn);
  expect(remote.quotes).toEqual(snapshot);
  expect(await remoteQuotes(page)).toEqual([saved]);
  expect(remote.number).toBe(1);
});

test('S3: archiving a brand keeps its spools quotable, so the two states stay independent', async ({ page, remote }) => {
  seed(remote);
  await signIn(page, { withProfile: false });
  await page.goto('/settings.html');
  await settingsReady(page);
  await expect(marcas(page).getByLabel('Marca guardada')).toHaveValue(brandA);
  page.once('dialog', dialog => dialog.accept());
  await marcas(page).getByRole('button', { name: 'Quitar marca' }).click();
  await expect(marcas(page).getByRole('status')).toContainText('Marca quitada de las listas');
  expect((await remoteRows(page, 'brands')).find(row => row.id === brandA)).toMatchObject({
    archived_at: stamp, quotable: true, revision: 2 });
  expect(quotableCalls(remote)).toEqual([]);
  // The archived brand leaves the maintenance lists, including the quoting list it no longer owns.
  await page.reload();
  await settingsReady(page);
  await expect(marcas(page).getByLabel('Marca guardada').locator(`option[value="${brandA}"]`)).toHaveCount(0);
  await expect(switchFor(page, 'Prueba')).toHaveCount(0);
  await expect(await toggle(page, 'Otra')).toBeChecked();
  // Its spools remain quotable: archiving withdraws nothing from the calculator.
  await page.goto('/');
  await calculatorReady(page);
  expect((await spoolOptions(page)).sort()).toEqual([`profile:${petgId}`, `profile:${plaId}`, `profile:${otherId}`].sort());
  expect((await pickerIds(page)).sort()).toEqual([`profile:${petgId}`, `profile:${plaId}`, `profile:${otherId}`].sort());
  expect(await remoteQuotes(page)).toEqual([]);
  expect(remote.number).toBe(0);
});
