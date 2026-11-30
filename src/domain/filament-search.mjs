import { filamentSample } from './filament-colors.mjs';
import { canonicalMaterial } from './materials.mjs';

// Pure projection over the catalog `buildSpoolCatalog` returns. Nothing is stored,
// no count is precomputed and no item is mutated: every number is derived per call.
const collator = new Intl.Collator('es-CL', { sensitivity: 'base', numeric: true });
const fold = text => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-CL');
const list = values => Array.isArray(values) ? values.map(fold).filter(Boolean) : [];

/** Purchased spools keep their color in `color`; catalog profiles in `filamentColor`. */
const colorLabel = item => String(item.filamentColor || item.color || '').trim();
const material = item => canonicalMaterial(String(item.material ?? '').trim());

const FACETS = [
  { name: 'brand', selection: 'brands', value: item => String(item.brand ?? '').trim(), label: value => value },
  { name: 'material', selection: 'materials', value: material, label: value => value },
  { name: 'color', selection: 'colors', value: item => fold(colorLabel(item)), label: (value, item) => colorLabel(item),
    // A group is only shown as a solid color when every spool in it carries the same
    // explicit hex. Otherwise the nominal name decides, so no sample is invented.
    decorate: items => {
      const explicit = items.map(item => filamentSample(item).approximate ? null : filamentSample(item).hex);
      const agreed = explicit[0] && explicit.every(hex => hex === explicit[0]) ? explicit[0] : null;
      return { sample: agreed ? { name: colorLabel(items[0]), hex: agreed, approximate: false }
        : filamentSample({ filamentColor: colorLabel(items[0]) }) };
    } },
];

const terms = text => fold(text).split(/\s+/).filter(Boolean);
const haystack = item => fold([item.name, item.label, item.brand, item.material, material(item), colorLabel(item),
  item.supplierSku, item.sku, item.code].filter(Boolean).join(' '));

/** Every term must match, so adding words narrows; each term may match any field. */
const matchesText = (item, queryTerms) => queryTerms.every(term => haystack(item).includes(term));
/** OR inside a facet, AND across facets. */
const matchesFacet = (item, facet, selections) =>
  !selections[facet.name].keys.length || selections[facet.name].keys.includes(fold(facet.value(item)));

function facetOptions(facet, items, queryTerms, selections) {
  const groups = new Map();
  for (const item of items) {
    if (!matchesText(item, queryTerms)) continue;
    // The facet's own selection is excluded; every other facet still applies, so the
    // count says what a click on this option would actually leave.
    if (!FACETS.every(other => other === facet || matchesFacet(item, other, selections))) continue;
    const value = facet.value(item);
    if (!value) continue;
    if (!groups.has(value)) groups.set(value, { value, label: facet.label(value, item), items: [] });
    groups.get(value).items.push(item);
  }
  const { keys, raw } = selections[facet.name];
  // A selection the other filters stranded stays listed at zero so it can be undone.
  for (const choice of raw) {
    const value = String(choice ?? '').trim();
    if (value && ![...groups.keys()].some(key => fold(key) === fold(value))) {
      groups.set(value, { value, label: value, items: [] });
    }
  }
  return [...groups.values()]
    .sort((a, b) => collator.compare(a.label, b.label) || collator.compare(a.value, b.value))
    .map(group => ({ value: group.value, label: group.label, count: group.items.length,
      selected: keys.includes(fold(group.value)),
      ...facet.decorate?.(group.items.length ? group.items : [{ filamentColor: group.label }]) }));
}

/**
 * @param {Array<object>} items catalog rows as returned by `buildSpoolCatalog`
 * @param {{text?: string, brands?: string[], materials?: string[], colors?: string[]}} query
 * @returns {{results: Array<object>, total: number, facets: {brand: object[], material: object[], color: object[]}}}
 */
export function searchFilaments(items = [], query = {}) {
  const catalog = Array.isArray(items) ? items : [];
  const queryTerms = terms(query.text);
  const selections = Object.fromEntries(FACETS.map(facet => [facet.name,
    { keys: list(query[facet.selection]), raw: Array.isArray(query[facet.selection]) ? query[facet.selection] : [] }]));
  const results = catalog.filter(item => matchesText(item, queryTerms)
    && FACETS.every(facet => matchesFacet(item, facet, selections)));
  return {
    results,
    total: catalog.length,
    facets: Object.fromEntries(FACETS.map(facet => [facet.name, facetOptions(facet, catalog, queryTerms, selections)])),
  };
}
