import test from 'node:test';
import assert from 'node:assert/strict';
import { searchFilaments } from '../src/domain/filament-search.mjs';
import { buildSpoolCatalog } from '../src/ui/spool-catalog.mjs';

const profile = (id, name, material, brand, filamentColor, extra = {}) => ({
  id, name, material, brand, filamentColor, purchasePrice: 15000, netWeightGrams: 1000, ...extra,
});
const profiles = [
  profile('a', 'PLA Basic', 'PLA', 'eSUN', 'Negro', { filamentColorHex: '#101010' }),
  profile('b', 'PLA Basic', 'PLA', 'eSUN', 'Blanco'),
  profile('c', 'PETG Pro', 'PETG', 'Sunlu', 'Negro'),
  profile('d', 'PLA Mate', 'PLA', 'Sunlu', 'Negro'),
];
const catalog = () => buildSpoolCatalog([], profiles);
const ids = result => result.results.map(item => item.id);
const option = (facet, value) => facet.find(entry => entry.value === value) ?? null;
const counts = facet => facet.map(({ value, count }) => [value, count]);

test('text search spans name, brand, material and color, and narrows term by term', () => {
  const items = catalog();
  assert.deepEqual(ids(searchFilaments(items, { text: 'pla' })), ['profile:a', 'profile:b', 'profile:d']);
  assert.deepEqual(ids(searchFilaments(items, { text: 'pla negro' })), ['profile:a', 'profile:d']);
  assert.deepEqual(ids(searchFilaments(items, { text: 'pla negro esun' })), ['profile:a']);
  assert.deepEqual(ids(searchFilaments(items, { text: '  petg   sunlu  ' })), ['profile:c']);
  assert.deepEqual(ids(searchFilaments(items, { text: '' })), items.map(item => item.id));
  assert.deepEqual(ids(searchFilaments(items)), items.map(item => item.id));
});

test('text search reads the code or sku when the item carries one', () => {
  const items = [...catalog(), { ...profile('e', 'PLA Seda', 'PLA', 'Creality', 'Dorado'), id: 'profile:e', supplierSku: 'CR-PLA-SILK-07' },
    { ...profile('f', 'ABS Duro', 'ABS', 'Creality', 'Gris'), id: 'profile:f', code: 'ABS-9001' }];
  assert.deepEqual(ids(searchFilaments(items, { text: 'silk-07' })), ['profile:e']);
  assert.deepEqual(ids(searchFilaments(items, { text: 'abs-9001' })), ['profile:f']);
  assert.deepEqual(ids(searchFilaments(items, { text: 'cr-pla-silk-07' })), ['profile:e']);
});

test('text search ignores case and accents in both the query and the catalog', () => {
  const items = buildSpoolCatalog([], [
    profile('a', 'PLA Café', 'PLA', 'eSUN', 'CAFÉ OSCURO'),
    profile('b', 'PLA Cafe', 'PLA', 'eSUN', 'Cafe claro'),
    profile('c', 'PLA Azul', 'PLA', 'eSUN', 'Azul'),
  ]);
  assert.deepEqual(ids(searchFilaments(items, { text: 'cafe' })), ['profile:a', 'profile:b']);
  assert.deepEqual(ids(searchFilaments(items, { text: 'CAFÉ' })), ['profile:a', 'profile:b']);
  assert.deepEqual(ids(searchFilaments(items, { text: 'café oscuro' })), ['profile:a']);
  assert.deepEqual(option(searchFilaments(items, { text: 'cafe' }).facets.color, 'cafe oscuro').label, 'CAFÉ OSCURO');
});

test('a facet counts with its own selection excluded and every other filter applied', () => {
  const items = catalog();
  const result = searchFilaments(items, { text: 'negro', brands: ['eSUN'] });
  assert.deepEqual(ids(result), ['profile:a']);
  // Own selection excluded: the other brands still report what a click would leave.
  assert.deepEqual(counts(result.facets.brand), [['eSUN', 1], ['Sunlu', 2]]);
  // Other facets and the search applied: only eSUN's matching materials and colors survive.
  assert.deepEqual(counts(result.facets.material), [['PLA', 1]]);
  assert.deepEqual(counts(result.facets.color), [['negro', 1]]);
  const unfiltered = searchFilaments(items, { brands: ['eSUN'] });
  assert.deepEqual(counts(unfiltered.facets.brand), [['eSUN', 2], ['Sunlu', 2]]);
  assert.deepEqual(counts(unfiltered.facets.material), [['PLA', 2]]);
  assert.deepEqual(counts(unfiltered.facets.color), [['blanco', 1], ['negro', 1]]);
  assert.deepEqual(counts(searchFilaments(items).facets.material), [['PETG', 1], ['PLA', 3]]);
  assert.deepEqual(counts(searchFilaments(items).facets.color), [['blanco', 1], ['negro', 3]]);
});

test('selection is OR inside a facet and AND across facets', () => {
  const items = catalog();
  assert.deepEqual(ids(searchFilaments(items, { brands: ['eSUN', 'Sunlu'] })), items.map(item => item.id));
  assert.deepEqual(ids(searchFilaments(items, { materials: ['PLA', 'PETG'], colors: ['negro'] })),
    ['profile:a', 'profile:c', 'profile:d']);
  assert.deepEqual(ids(searchFilaments(items, { brands: ['Sunlu'], materials: ['PLA'] })), ['profile:d']);
  assert.deepEqual(ids(searchFilaments(items, { brands: ['eSUN'], materials: ['PETG'] })), []);
  assert.deepEqual(ids(searchFilaments(items, { brands: ['eSUN'], colors: ['Negro'] })), ['profile:a']);
  const marked = searchFilaments(items, { brands: ['eSUN'], materials: ['PLA'] });
  assert.deepEqual(marked.facets.brand.map(entry => [entry.value, entry.selected]), [['eSUN', true], ['Sunlu', false]]);
});

test('an empty result keeps the facets usable and reports no matches', () => {
  const items = catalog();
  const empty = searchFilaments(items, { text: 'inexistente' });
  assert.deepEqual(empty.results, []);
  assert.equal(empty.total, 4);
  assert.deepEqual(empty.facets, { brand: [], material: [], color: [] });
  // A selection that no longer matches stays listed at zero so it can be undone.
  const stranded = searchFilaments(items, { brands: ['eSUN'], materials: ['PETG'] });
  assert.deepEqual(ids(stranded), []);
  assert.deepEqual(counts(stranded.facets.material), [['PETG', 0], ['PLA', 2]]);
  assert.deepEqual(counts(stranded.facets.brand), [['eSUN', 0], ['Sunlu', 1]]);
  assert.deepEqual(searchFilaments([], { text: 'pla' }), { results: [], total: 0, facets: { brand: [], material: [], color: [] } });
});

test('an item without a representable sample stays groupable and no color is invented', () => {
  const items = buildSpoolCatalog([{ id: 's1', purchaseId: 'p1', date: '2025-02-28', material: 'PLA', brand: 'Sur', color: 'Ámbar', purchasePrice: 18000, netWeightGrams: 800 }], [
    profile('a', 'PLA Arcoiris', 'PLA', 'eSUN', 'Arcoiris'),
    profile('b', 'PLA Negro', 'PLA', 'eSUN', 'Negro'),
    profile('c', 'PLA sin color', 'PLA', 'eSUN', ''),
  ]);
  const all = searchFilaments(items);
  assert.equal(all.results.length, 4);
  const rainbow = option(all.facets.color, 'arcoiris');
  assert.deepEqual(rainbow, { value: 'arcoiris', label: 'Arcoiris', count: 1, selected: false, sample: { name: 'Arcoiris', hex: null, approximate: false } });
  assert.deepEqual(option(all.facets.color, 'negro').sample, { name: 'Negro', hex: '#000000', approximate: true });
  // The purchased spool carries its color in `color`, and it is grouped from there.
  assert.deepEqual(option(all.facets.color, 'ambar').count, 1);
  assert.deepEqual(ids(searchFilaments(items, { text: 'ambar' })), ['purchase:s1']);
  // A spool with no color text is never given one, and never leaves the results.
  assert.equal(option(all.facets.color, ''), null);
  assert.deepEqual(all.facets.color.map(entry => entry.value), ['ambar', 'arcoiris', 'negro']);
  assert.deepEqual(ids(searchFilaments(items, { brands: ['eSUN'] })), ['profile:a', 'profile:b', 'profile:c']);
  assert.deepEqual(ids(searchFilaments(items, { colors: ['arcoiris'] })), ['profile:a']);
});

test('a color group shows an explicit sample only when every spool in it agrees', () => {
  const items = buildSpoolCatalog([], [
    profile('a', 'PLA Dorado', 'PLA', 'eSUN', 'Dorado', { filamentColorHex: '#D4AF37' }),
    profile('b', 'PLA Dorado', 'PLA', 'Sunlu', 'Dorado', { filamentColorHex: '#D4AF37' }),
    profile('c', 'PLA Negro', 'PLA', 'eSUN', 'Negro', { filamentColorHex: '#101010' }),
    profile('d', 'PLA Negro', 'PLA', 'Sunlu', 'Negro'),
  ]);
  const facet = searchFilaments(items).facets.color;
  assert.deepEqual(option(facet, 'dorado').sample, { name: 'Dorado', hex: '#D4AF37', approximate: false });
  // The group disagrees, so it falls back to the name and never claims one spool's hex for the rest.
  assert.deepEqual(option(facet, 'negro').sample, { name: 'Negro', hex: '#000000', approximate: true });
});

test('the search is pure: neither the catalog nor the query is mutated and items are shared by reference', () => {
  const items = catalog();
  const before = structuredClone(items);
  const query = { text: 'pla', brands: ['eSUN'], materials: [], colors: [] };
  const queryBefore = structuredClone(query);
  const result = searchFilaments(items, query);
  assert.deepEqual(items, before);
  assert.deepEqual(query, queryBefore);
  assert.equal(result.results[0], items[0]);
});
