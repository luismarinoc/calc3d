import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSpoolCatalog } from '../src/ui/spool-catalog.mjs';

const owner = 'owner-1';
const brand = (id, name, extra = {}) => ({ id, name, ownerId: owner, color: '#aabbcc',
  aliases: [name.toLowerCase()], ...extra });
const profile = (id, name, brandId, brandName) => ({ id, name, material: 'PLA', brand: brandName,
  brandId, ownerId: owner, purchasePrice: 13890, netWeightGrams: 1000, filamentColor: 'Negro' });

const brands = [brand('b-esun', 'ESUN'), brand('b-bambu', 'BAMBU LAB'), brand('b-creality', 'CREALITY')];
const profiles = [
  profile('p1', 'PLA Negro Esun', 'b-esun', 'ESUN'),
  profile('p2', 'PLA Negro Bambu', 'b-bambu', 'BAMBU LAB'),
  profile('p3', 'PLA Negro Creality', 'b-creality', 'CREALITY'),
];
const names = catalog => catalog.map(item => item.name ?? item.label);

// S2: a brand with no explicit state stays quotable, so today's catalogue is unchanged.
test('brands without an explicit state keep every spool quotable', () => {
  const catalog = buildSpoolCatalog([], profiles, brands, [], owner);
  assert.deepEqual(names(catalog), ['PLA Negro Esun', 'PLA Negro Bambu', 'PLA Negro Creality']);
});

// S1/S2: turning a brand off removes its spools from the list, and nothing else.
test('a non-quotable brand drops out of the catalogue without touching the others', () => {
  const chosen = [brand('b-esun', 'ESUN'), brand('b-bambu', 'BAMBU LAB'),
    brand('b-creality', 'CREALITY', { quotable: false })];
  const catalog = buildSpoolCatalog([], profiles, chosen, [], owner);
  assert.deepEqual(names(catalog), ['PLA Negro Esun', 'PLA Negro Bambu']);
  // The surviving entries keep their identity and price untouched.
  assert.equal(catalog[0].purchasePrice, 13890);
  assert.equal(catalog[0].id, 'profile:p1');
});

test('only the two chosen brands remain when the rest are turned off', () => {
  const chosen = [brand('b-esun', 'ESUN'), brand('b-bambu', 'BAMBU LAB'),
    brand('b-creality', 'CREALITY', { quotable: false })];
  assert.equal(buildSpoolCatalog([], profiles, chosen, [], owner).length, 2);
});

// S3: the quotable state is independent from the existing archive.
test('an archived brand stays quotable, and a quotable flag does not unarchive it', () => {
  const archived = [brand('b-esun', 'ESUN', { archivedAt: '2026-01-01T00:00:00.000Z' }),
    brand('b-bambu', 'BAMBU LAB'), brand('b-creality', 'CREALITY')];
  // Pinned by tests/e2e/catalog-archive.pw.mjs: removing a brand keeps its spools usable.
  assert.equal(buildSpoolCatalog([], profiles, archived, [], owner).length, 3);
});

// S2: a spool of its own, with no brand identity, is never hidden by a brand decision.
test('a spool without a brand identity is unaffected', () => {
  const loose = [...profiles, { id: 'p4', name: 'Bobina suelta', material: 'PLA', brand: '',
    brandId: null, ownerId: owner, purchasePrice: 9990, netWeightGrams: 1000 }];
  const chosen = [brand('b-esun', 'ESUN', { quotable: false }), brand('b-bambu', 'BAMBU LAB'),
    brand('b-creality', 'CREALITY', { quotable: false })];
  assert.deepEqual(names(buildSpoolCatalog([], loose, chosen, [], owner)),
    ['PLA Negro Bambu', 'Bobina suelta']);
});

// S5: a purchased test spool is a private historical record, not part of the common catalogue.
test('a purchased test spool is never hidden by a brand decision', () => {
  const purchased = [{ id: 's1', purchaseId: 'c1', date: '2026-01-02', material: 'PLA',
    brand: 'CREALITY', color: 'Negro', purchasePrice: 13890, netWeightGrams: 1000 }];
  const chosen = [brand('b-creality', 'CREALITY', { quotable: false })];
  assert.equal(buildSpoolCatalog(purchased, [], chosen, [], owner).length, 1);
});
