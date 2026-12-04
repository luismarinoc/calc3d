import { evaluate, FILAMENT_LIMIT, filamentFields } from './ui/quote.mjs';
import { createRemoteRepositories } from './data/supabase.mjs';
import { protectPage } from './auth/protected-page.mjs';
import { buildSpoolCatalog } from './ui/spool-catalog.mjs';
import { orderSpoolsForDisplay } from './ui/spool-order.mjs';
import { historicalSpool, selectedSpool } from './ui/spool-selection.mjs';
import { createBrandProfilePicker } from './ui/brand-profile-picker.mjs';
import { createFilamentPickerDialog } from './ui/filament-picker-dialog.mjs';

const form = document.querySelector('#quote-form');
const clientFields = { name: document.querySelector('#client-name'), phone: document.querySelector('#client-phone'), email: document.querySelector('#client-email') };
const clientValues = () => Object.fromEntries(Object.entries(clientFields).map(([name, input]) => [name, input.value]));
function showClient(open) {
  document.querySelector('#client-toggle').setAttribute('aria-expanded', String(open));
  document.querySelector('#client-fields').hidden = !open;
}
document.querySelector('#client-toggle').addEventListener('click', () => showClient(document.querySelector('#client-fields').hidden));
function setClient(client = {}) {
  const values = client ?? {};
  for (const [name, input] of Object.entries(clientFields)) input.value = values[name] || '';
  showClient(Object.values(values).some(Boolean));
}
const spoolSelect = form.elements.namedItem('spoolId');
/* A catalogue of 1.127 spools cannot be chosen from a list, so the calculator opens a dialog with
   a search field and facet counts. The native select still owns the selection identity. */
const spoolPicker = createFilamentPickerDialog(spoolSelect, {
  root: document.querySelector('.calculator-spool-picker'),
  listId: 'calculator-spool-picker-list',
  label: 'Bobina de prueba',
  formatRow: item => item.label,
  describe: item => spoolPriceShort(item),
});
const printerSelect = form.elements.namedItem('printerProfile');
let repositories;
let printerState = null;
let settings = { snapshot: () => printerState, error: null };
let historyRecords = [];
let historyError = '';
let saving = false;
let accessible = false;
let pinnedPrinter = null;
let historicalCopy = false;
let catalogRole = null;
const fixed = ['watts', 'electricityPricePerKwh', 'replacementCost', 'replacementLifetimeHours'];
function applyPrinter(printer) {
  pinnedPrinter = printer;
  for (const key of fixed) form.elements.namedItem(key).value = String(printer[key]);
  document.querySelector('#printer-name-current').textContent = printer.name;
}
function printerFromForm(saved) {
  if (!saved?.printerInstanceId) return null;
  return {
    id: saved.printerInstanceId, name: saved.printerName, modelId: saved.printerModelId,
    ...Object.fromEntries(fixed.map((key) => [key, Number(saved[key])])),
  };
}
function restorePrinter(saved = {}) {
  historicalCopy = true;
  const historical = printerFromForm(saved);
  printerSelect.replaceChildren();
  refreshPrinters();
  if (historical) {
    const option = [...printerSelect.options].find((item) => item.value === historical.id);
    if (option) option.textContent = `${historical.name} · copia histórica`;
    else printerSelect.add(new Option(`${historical.name} · copia histórica`, historical.id));
    printerSelect.value = historical.id;
    applyPrinter(historical);
  } else {
    // A legacy record has no installed-printer identity. Never attribute it to the active instance.
    printerSelect.add(new Option('Sin perfil instalado · copia histórica', 'historical-unassociated'));
    printerSelect.value = 'historical-unassociated';
    pinnedPrinter = null;
    document.querySelector('#printer-name-current').textContent = 'Sin perfil instalado · copia histórica';
  }
}
function refreshPrinters() {
  const state = settings.snapshot();
  printerSelect.replaceChildren();
  if (!state) { printerSelect.add(new Option('Configuración no disponible', '')); return; }
  for (const printer of state.printers) printerSelect.add(new Option(printer.name, printer.id));
}
function resetPrinter() {
  historicalCopy = false;
  refreshPrinters();
  const state = settings.snapshot();
  if (state) {
    printerSelect.value = state.activeId;
    applyPrinter(state.printers.find((printer) => printer.id === state.activeId));
  } else {
    pinnedPrinter = null;
    document.querySelector('#printer-name-current').textContent = 'Configuración no disponible';
  }
}
const commercial = document.querySelector('#commercial');
const currency = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 });
let catalog = [];
let pinnedSpool = null;
const catalogError = document.querySelector('#purchase-catalog-error');
let current;
/**
 * The quotation already registered and on screen: its folio, the moment it was registered and a
 * fingerprint of the data that reached the record. Memory only, never persisted: a reload starts
 * an unregistered draft, which is what it is.
 */
let registered = null;
/** Everything the record is built from, so an untouched quotation reprints its own folio. */
const quoteFingerprint = () => JSON.stringify([values(), clientValues()]);
const tabs = [document.querySelector('#calculator-tab'), document.querySelector('#history-tab')];
const panels = [document.querySelector('#calculator-panel'), document.querySelector('#history-panel')];
function showView(index, focus = false) {
  tabs.forEach((tab, position) => {
    const selected = position === index;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panels[position].hidden = !selected;
  });
  if (focus) tabs[index].focus();
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => showView(index));
  tab.addEventListener('keydown', (event) => {
    const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    showView(next, true);
  });
});

// Whole CLP hides what a gram actually costs, so the per-gram figure keeps its cents.
const currencyPerGram = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/**
 * What the filament cost the business, for the administrator who maintains the catalogue.
 * A member quotes without it. This keeps the price off the screen; it does not protect it,
 * because the browser already holds every spool's price to compute the material cost.
 */
function spoolPrice(spool) {
  if (catalogRole !== 'admin' || !spool) return '';
  const price = Number(spool.purchasePrice);
  const weight = Number(spool.netWeightGrams);
  if (!Number.isFinite(price) || !Number.isFinite(weight) || weight <= 0) return '';
  const perGram = price / weight;
  return ` · ${currency.format(perGram * 1000)}/kg · ${currencyPerGram.format(perGram)}/g`;
}
/** The same administrator-only figure as `spoolPrice`, without the leading separator. */
function spoolPriceShort(spool) {
  return spoolPrice(spool).replace(/^ · /, '');
}
function describeSpool() {
  const spool = catalog.find(item => item.id === spoolSelect.value);
  document.querySelector('#spool-info').replaceChildren();
  const info = document.querySelector('#spool-info');
  if (!catalog.length) {
    info.append(catalogRole === 'admin' ? 'No hay bobinas configuradas. ' : 'Todavía no hay bobinas disponibles en el catálogo común.');
    if (catalogRole === 'admin') {
      const link = document.createElement('a'); link.href = './settings.html'; link.textContent = 'Configurar bobinas';
      info.append(link);
    }
  } else if (spool?.purchaseId) {
    info.textContent = `Compra de prueba ${spool.purchaseId} · bobina ${spool.spoolId} · ${spool.material}, ${spool.brand}, ${spool.color} · ${spool.date}${spoolPrice(spool)}. No representa saldo disponible ni descuenta consumo.`;
  } else if (spool) info.textContent = `${spool.label}${spoolPrice(spool)}`;
  else info.textContent = 'La bobina guardada ya no está disponible. La copia conserva su costo original; selecciona una bobina disponible para un cálculo nuevo.';
}
function setSpool() {
  pinnedSpool = null;
  describeSpool();
  render();
}
function values() {
  const data = Object.fromEntries([...new FormData(form).entries()]);
  if (data.calculationMode !== 'reference') {
    for (const name of ['replacementCost', 'replacementLifetimeHours', 'errorPercent', 'multiplierPreset', 'customMultiplier',
      ...workmanshipFields, ...shippingFields, ...filamentFields]) delete data[name];
  }
  const spool = selectedSpool(catalog, data.spoolId, pinnedSpool);
  if (spool) {
    data.purchasePrice = spool.purchasePrice;
    data.netWeightGrams = spool.netWeightGrams;
  }
  if (pinnedPrinter) {
    data.printerInstanceId = pinnedPrinter.id;
    data.printerName = pinnedPrinter.name;
    data.printerModelId = pinnedPrinter.modelId;
  }
  return data;
}
function row(parent, label, amount, presentation = '', share = null) {
  const line = document.createElement('div');
  line.className = `result-row${presentation ? ` ${presentation}` : ''}`;
  const name = document.createElement('span');
  name.textContent = label;
  line.append(name);
  // A cost states its weight as a number as well as a bar: the share must never be
  // readable from width or colour alone.
  if (share !== null) {
    const portion = document.createElement('span');
    portion.className = 'share';
    portion.textContent = `${share}%`;
    line.style.setProperty('--share', String(share));
    line.append(portion);
  }
  const value = document.createElement('strong');
  value.textContent = currency.format(amount);
  line.append(value);
  parent.append(line);
}
/**
 * Whole percentages that add up to exactly 100, by giving the leftover points to the
 * largest remainders. Rounding each share on its own would show 99% or 101% of a total.
 */
function costShares(entries, total) {
  const portions = new Map(entries.map(([key]) => [key, 0]));
  if (!(total > 0)) return portions;
  const exact = entries.map(([key, value]) => [key, value / total * 100]);
  for (const [key, value] of exact) portions.set(key, Math.floor(value));
  let left = 100 - [...portions.values()].reduce((sum, value) => sum + value, 0);
  const byRemainder = exact
    .map(([key, value], index) => ({ key, remainder: value - Math.floor(value), index }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { key } of byRemainder) {
    if (left <= 0) break;
    portions.set(key, portions.get(key) + 1);
    left -= 1;
  }
  return portions;
}
// Current costs the legacy calculator never had. A legacy copy must neither show them
// nor inherit them from the draft it replaces.
const workmanshipInputs = ['postProcessingMinutes', 'packagingMinutes', 'customerSupportMinutes', 'workmanshipRatePerHour'];
const workmanshipFields = [...workmanshipInputs, 'workmanshipUnit'];
function clearWorkmanship() {
  for (const name of workmanshipInputs) {
    const field = form.elements.namedItem(name);
    if (field) field.value = '';
  }
  const unit = form.elements.namedItem('workmanshipUnit');
  if (unit) unit.value = 'minutes';
  showTimeUnit();
}
// Packaging and shipping are current costs too: the legacy calculation discards them on save,
// so a legacy copy must neither show them nor inherit them from the draft it replaces.
const shippingInputs = ['packagingCost', 'shippingCost'];
const shippingFields = [...shippingInputs, 'shippingPayer'];
function clearShipping() {
  for (const name of shippingInputs) {
    const field = form.elements.namedItem(name);
    if (field) field.value = '';
  }
  const payer = form.elements.namedItem('shippingPayer');
  if (payer) payer.value = 'reference';
}
/**
 * A job may consume up to four filaments. Row 1 is the existing `spoolId`/`grams` pair;
 * rows 2 to 4 are the indexed fields the server accepts, each picking its bobina from the
 * same catalog, so a price or a weight is never typed by hand. A row is offered exactly
 * when it holds something: a cleared row is a removed row, and no separate state can ever
 * disagree with the form. The legacy calculation never knew them, so `values()` drops them
 * and the rows stay out of a legacy copy.
 */
const filamentIndexes = Array.from({ length: FILAMENT_LIMIT - 1 }, (_unused, offset) => offset + 2);
const filamentControls = (index) => ({
  row: document.querySelector(`#filament-row-${index}`),
  spool: form.elements.namedItem(`filamentSpoolId${index}`),
  grams: form.elements.namedItem(`filamentGrams${index}`),
});
const filamentFilled = (index) => {
  const { spool, grams } = filamentControls(index);
  return (spool?.value ?? '') !== '' || (grams?.value ?? '') !== '';
};
function selectFilamentSpool(index, value) {
  const { spool } = filamentControls(index);
  if (!spool) return;
  // Keep a bobina that left the catalog explicit instead of silently dropping its filament.
  if (value !== '' && ![...spool.options].some((option) => option.value === value)) {
    spool.add(new Option(`Bobina no disponible · ${value}`, value));
  }
  spool.value = value;
}
/* Each extra row chooses from the same dialog as row 1. Emptying a row is what removes it, and
   the row's own "Quitar filamento" button already does that, so the dialog offers no empty option. */
const filamentPickers = new Map(filamentIndexes.flatMap((index) => {
  const { spool } = filamentControls(index);
  const root = spool?.closest('.spool-picker');
  if (!spool || !root) return [];
  return [[index, createFilamentPickerDialog(spool, {
    root,
    listId: `filament-row-${index}-picker-list`,
    label: `Bobina del filamento ${index}`,
    title: `Elegir el filamento ${index}`,
    formatRow: item => item.label,
    describe: item => spoolPriceShort(item),
  })]];
}));
/** The extra rows read the same catalog as `spoolId`, in the same display order. */
function refreshFilamentOptions() {
  for (const index of filamentIndexes) {
    const { spool } = filamentControls(index);
    if (!spool) continue;
    const chosen = spool.value;
    spool.replaceChildren();
    spool.add(new Option('Sin bobina adicional', ''));
    for (const item of orderSpoolsForDisplay(catalog)) spool.add(new Option(item.label, item.id));
    spool.value = [...spool.options].some((option) => option.value === chosen) ? chosen : '';
    filamentPickers.get(index)?.render(orderSpoolsForDisplay(catalog), !catalog.length);
  }
}
function syncFilamentRows() {
  const reference = form.elements.namedItem('calculationMode').value === 'reference';
  let used = 0;
  for (const index of filamentIndexes) {
    const filled = filamentFilled(index);
    if (filled) used += 1;
    const { row } = filamentControls(index);
    if (row) row.hidden = !reference || !filled;
  }
  // Four is the ceiling the server enforces, and an empty catalog has nothing to offer.
  document.querySelector('#add-filament').hidden = !reference || !catalog.length || used >= filamentIndexes.length;
}
function clearFilaments() {
  for (const index of filamentIndexes) {
    const { spool, grams } = filamentControls(index);
    if (spool) spool.value = '';
    if (grams) grams.value = '';
  }
}
function addFilament() {
  const next = filamentIndexes.find((index) => !filamentFilled(index));
  if (next === undefined || !catalog.length) return;
  // The first catalog identity, as row 1 uses: a row never takes its price from display order.
  selectFilamentSpool(next, catalog[0].id);
  syncFilamentRows();
  render();
}
function removeFilament(index) {
  // The rows below move up, so what is left always reads as a contiguous list.
  const remaining = filamentIndexes.filter((position) => position !== index && filamentFilled(position))
    .map((position) => {
      const { spool, grams } = filamentControls(position);
      return { spool: spool?.value ?? '', grams: grams?.value ?? '' };
    });
  clearFilaments();
  for (const [offset, value] of remaining.entries()) {
    const target = filamentIndexes[offset];
    selectFilamentSpool(target, value.spool);
    const { grams } = filamentControls(target);
    if (grams) grams.value = value.grams;
  }
  syncFilamentRows();
  render();
}
document.querySelector('#add-filament').addEventListener('click', addFilament);
for (const button of document.querySelectorAll('[data-remove-filament]')) {
  button.addEventListener('click', () => removeFilament(Number(button.dataset.removeFilament)));
}
const timeInputs = ['postProcessingMinutes', 'packagingMinutes', 'customerSupportMinutes'];
let timeUnit = 'minutes';
/**
 * The selector changes how the three times are expressed, never how long they are: switching
 * unit converts what is on screen, so the cost does not move. Minutes always reach the domain.
 */
function showTimeUnit({ convert = false } = {}) {
  const hours = form.elements.namedItem('workmanshipUnit')?.value === 'hours';
  const unit = hours ? 'hours' : 'minutes';
  if (convert && unit !== timeUnit) {
    for (const name of timeInputs) {
      const field = form.elements.namedItem(name);
      const value = Number(field?.value);
      if (!field || field.value === '' || !Number.isFinite(value)) continue;
      field.value = String(hours ? Math.round(value / 60 * 100) / 100 : Math.round(value * 60));
    }
  }
  timeUnit = unit;
  for (const label of document.querySelectorAll('.time-label')) {
    label.textContent = `${label.dataset.timeLabel} · ${hours ? 'hrs' : 'min'}`;
  }
  for (const name of timeInputs) {
    const field = form.elements.namedItem(name);
    if (field) field.step = hours ? '0.25' : '1';
  }
}

/** The workbench shows each block's weight next to its name while editing. */
function sectionAmount(id, amount, caption = '') {
  const target = document.querySelector(id);
  if (!target) return;
  target.replaceChildren();
  if (amount === null) return;
  target.append(currency.format(amount));
  if (caption) {
    const note = document.createElement('small');
    note.textContent = caption;
    target.append(note);
  }
}
function showSectionAmounts(result) {
  if (!result) {
    sectionAmount('#amount-material', null);
    sectionAmount('#amount-production', null);
    sectionAmount('#amount-workmanship', null);
    sectionAmount('#amount-shipping', null);
    return;
  }
  const grams = Number(form.elements.namedItem('grams').value);
  // A job can weigh more than its first row: the subtotal is the whole material and the
  // caption the whole weight, with the number of colours only when there is more than one.
  const weight = Number.isFinite(result.filamentGrams) ? result.filamentGrams : grams;
  const colours = (current?.input?.filaments ?? []).filter((entry) => entry.grams > 0).length;
  sectionAmount('#amount-material', result.breakdown.material,
    Number.isFinite(weight) ? `${weight} g${colours > 1 ? ` · ${colours} colores` : ''}` : '');
  const production = result.breakdown.electricity + result.breakdown.wear + result.breakdown.allowance + result.breakdown.extras;
  const hours = Number(form.elements.namedItem('hours').value) || 0;
  const minutes = Number(form.elements.namedItem('minutes').value) || 0;
  sectionAmount('#amount-production', production, `${hours} h ${minutes} min`);
  const worked = ['postProcessingMinutes', 'packagingMinutes', 'customerSupportMinutes']
    .reduce((sum, name) => sum + (Number(form.elements.namedItem(name)?.value) || 0), 0);
  const inHours = form.elements.namedItem('workmanshipUnit')?.value === 'hours';
  sectionAmount('#amount-workmanship', result.breakdown.workmanship ?? 0, `${worked} ${inHours ? 'hrs' : 'min'}`);
  // The subtotal is the packaging, the only part of this section that is actually a cost.
  sectionAmount('#amount-shipping', result.breakdown.packaging ?? 0, result.shippingAmount > 0 ? 'envío aparte' : '');
}
/**
 * The browser's own print-to-PDF is what produces the file, so the printed sheet has to be
 * the quotation itself: the editing page and the costing panel are hidden by the print
 * stylesheet, and nothing the client is not quoted reaches this region.
 */
const sheetDate = new Intl.DateTimeFormat('es-CL', { day: 'numeric', month: 'long', year: 'numeric' });
/** The owner's decision: a quotation is valid for fifteen days from the day it is issued. */
const QUOTE_VALID_DAYS = 15;
const addDays = (date, days) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
/** One adjustment line, which exists only because its amount is not zero. */
function sheetRow(parent, label, amount, sign = '') {
  const line = document.createElement('div');
  const name = document.createElement('span');
  name.textContent = label;
  const value = document.createElement('strong');
  value.textContent = `${sign}${currency.format(amount)}`;
  line.append(name, value);
  parent.append(line);
}
/** A percentage adjustment names its rate; a flat amount has none to name. */
function adjustmentLabel(label, type, value) {
  const rate = Number(value);
  return type === 'percent' && Number.isFinite(rate) && rate > 0 ? `${label} · ${rate}%` : label;
}
/**
 * One fact row of the sheet, which exists only when it has something to state: both the term and
 * its value go when the value is empty, so the client never receives a blank to fill in.
 */
function sheetFact(id, value) {
  const text = String(value ?? '').trim();
  const target = document.querySelector(`#${id}`);
  target.textContent = text;
  target.hidden = !text;
  document.querySelector(`#${id}-term`).hidden = !text;
}
/**
 * What the client is told the job is printed in: the spool's material, its brand and its filament
 * colour, falling back to the spool's own name when no material was recorded. The purchase price
 * per kilo and per gram that `spoolPrice` adds on screen is the owner's costing and stays off the
 * sheet; a historical copy pins only the figures it was costed with, so it has no identity to show.
 */
function spoolIdentity(spool) {
  if (!spool) return '';
  const parts = [spool.material, spool.brand, spool.filamentColor || spool.color]
    .map(part => String(part ?? '').trim()).filter(Boolean);
  return parts.length ? parts.join(' · ') : String(spool.name ?? '').trim();
}
/** The estimated print time as the client reads it, with no unit that would read as zero. */
function printTime() {
  const hours = Number(form.elements.namedItem('hours').value) || 0;
  const minutes = Number(form.elements.namedItem('minutes').value) || 0;
  return [hours > 0 ? `${hours} h` : '', minutes > 0 ? `${minutes} min` : ''].filter(Boolean).join(' ');
}
function renderQuoteSheet(number = '', issuedAt = new Date()) {
  const result = current?.error ? null : current?.result;
  // With no folio there is no quotation to hand over, so nothing goes on paper: printing from
  // the browser's own Cmd+P would otherwise sheet an unnumbered draft, or a zero total for a
  // purpose that has no sale price. Inline `!important` is what overrides the print rule here.
  const sheet = document.querySelector('#quote-sheet');
  if (number) sheet.style.removeProperty('display');
  else sheet.style.setProperty('display', 'none', 'important');
  document.querySelector('#sheet-number').textContent = ['Cotización', number].filter(Boolean).join(' ');
  document.querySelector('#sheet-issued').textContent = `Emitida el ${sheetDate.format(issuedAt)}`;
  document.querySelector('#sheet-valid').textContent = `Válida hasta el ${sheetDate.format(addDays(issuedAt, QUOTE_VALID_DAYS))}`;
  // The client by name, and the way back to them. Each contact is a row of its own, and a contact
  // that was never captured is no row at all.
  const client = clientValues();
  sheetFact('sheet-client', client.name);
  sheetFact('sheet-phone', client.phone);
  sheetFact('sheet-email', client.email);
  document.querySelector('#sheet-job').textContent = form.elements.namedItem('title').value.trim();
  // The job detail the client is entitled to: what it is printed in, how much of it the job
  // consumes and how long the machine runs. Never what any of that cost the business.
  sheetFact('sheet-material', spoolIdentity(selectedSpool(catalog, spoolSelect.value, pinnedSpool)));
  // A job can weigh more than its first filament row, so the quoted weight is the whole material.
  const grams = Number.isFinite(result?.filamentGrams) ? result.filamentGrams
    : Number(form.elements.namedItem('grams').value);
  sheetFact('sheet-grams', Number.isFinite(grams) && grams > 0 ? `${grams} g` : '');
  sheetFact('sheet-time', printTime());
  const adjust = document.querySelector('#sheet-adjust');
  adjust.replaceChildren();
  document.querySelector('#sheet-total').textContent = '';
  // S6 is not loaded yet: with no shop contact the line is omitted, never a placeholder.
  const shop = settings.snapshot()?.shop;
  document.querySelector('#sheet-contact').textContent =
    [shop?.email, shop?.phone].map(value => String(value ?? '').trim()).filter(Boolean).join(' · ');
  if (!result) return;
  if (result.discountAmount > 0) {
    sheetRow(adjust, adjustmentLabel('Descuento', form.elements.namedItem('discountType').value,
      form.elements.namedItem('discountValue').value), result.discountAmount, '−');
  }
  if (result.surchargeAmount > 0) {
    sheetRow(adjust, adjustmentLabel('Recargo', form.elements.namedItem('surchargeType').value,
      form.elements.namedItem('surchargeValue').value), result.surchargeAmount);
  }
  // Shipping reaches the sheet only when the client is the one paying it.
  const shipping = result.shippingPaidByClient && result.shippingAmount > 0;
  if (shipping) sheetRow(adjust, 'Envío', result.shippingAmount);
  document.querySelector('#sheet-total').textContent =
    currency.format(shipping && result.clientTotal !== undefined ? result.clientTotal : result.finalPrice);
}
/** Kebab-case without accents, bounded so the downloaded filename stays readable. */
function slug(value, limit = 40) {
  return String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/gu, '')
    .toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-+|-+$/gu, '')
    .slice(0, limit).replace(/-+$/gu, '');
}
const printDay = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
/** The filename is the only place the browser lets the quotation identify itself. */
function printFilename(number, issuedAt) {
  return ['cotizacion', number, slug(form.elements.namedItem('title').value),
    slug(clientValues().name), printDay(issuedAt)].filter(Boolean).join('-');
}
document.querySelector('#print-quote').addEventListener('click', async () => {
  const button = document.querySelector('#print-quote');
  if (button.disabled) return;
  // The `COT-` number is minted by the server on save, so every sheet handed out is registered.
  // A reprint is not a new quotation, though: the folio is a commercial correlative, not a count
  // of print dialogs, and asking for the same PDF again — or cancelling the dialog and retrying —
  // must not burn a number or duplicate the record. Only an unregistered quotation, or one edited
  // since it was registered, reaches the server.
  let quote = registered?.fingerprint === quoteFingerprint() ? registered : null;
  if (quote) {
    document.querySelector('#feedback').textContent =
      `Se reimprimió ${quote.number} sin registrar otra cotización.`;
  } else {
    if (!await saveQuote()) return;
    quote = registered;
    if (!quote) return;
  }
  renderQuoteSheet(quote.number, quote.issuedAt);
  const previous = document.title;
  document.title = printFilename(quote.number, quote.issuedAt);
  // Restored whether the dialog printed or was cancelled: the page keeps its own name. A print
  // that throws is the browser refusing the dialog, not a failure of the quotation, so it is not
  // left as an unhandled rejection.
  try { window.print(); } catch { /* Nothing was delivered; the page stays as it was. */ }
  finally { document.title = previous; }
});
function canSaveSpool() {
  return catalog.some(item => item.id === spoolSelect.value) ||
    (pinnedSpool?.id === spoolSelect.value && pinnedSpool.id.startsWith('demo-'));
}
function render() {
  current = evaluate(values(), pinnedSpool && !catalog.some(item => item.id === pinnedSpool.id) ? [...catalog, pinnedSpool] : catalog);
  const error = document.querySelector('#form-error');
  const content = document.querySelector('#result-content');
  const save = document.querySelector('#save');
  content.replaceChildren();
  for (const input of form.querySelectorAll('[aria-invalid]')) {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  }
  const unavailable = pinnedSpool && !canSaveSpool();
  error.hidden = !current.error && !settings.error && !unavailable;
  error.textContent = settings.error || current.error || (unavailable ? 'La bobina guardada no está disponible; selecciona una bobina válida antes de guardar.' : '');
  save.disabled = !accessible || saving || !!current.error || !!settings.error || !canSaveSpool();
  if (current.error) {
    const field = current.field && form.elements.namedItem(current.field);
    if (field) { field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', 'form-error'); }
    const placeholder = document.createElement('p');
    placeholder.className = 'empty';
    placeholder.textContent = 'Corrige los datos para ver un cálculo actualizado.';
    content.append(placeholder);
    showSectionAmounts(null);
    // Nothing to put on paper while the numbers are not usable.
    document.querySelector('#print-quote').disabled = true;
    document.querySelector('#print-note').hidden = true;
    renderQuoteSheet();
    return;
  }
  const result = current.result;
  showSectionAmounts(result);
  // Internal use and gifts have no sale price, and the only figures they do have are the
  // owner's own costs, which must never reach a client sheet. So no sheet is offered.
  const nonSale = current.input.purpose !== 'sale';
  const note = document.querySelector('#print-note');
  note.hidden = !nonSale;
  note.textContent = nonSale
    ? 'La hoja de cotización es para el cliente: un trabajo de uso interno o un regalo no tiene precio de venta, así que no se emite PDF.'
    : '';
  document.querySelector('#print-quote').disabled = save.disabled || nonSale;
  renderQuoteSheet();
  const labels = { material: 'Material', electricity: 'Electricidad', depreciation: 'Depreciación', wear: 'Desgaste', allowance: 'Imprevistos', workmanship: 'Mano de obra', packaging: 'Empaque', extras: 'Otros costos' };
  const historicalCosts = result.breakdown.maintenance + result.breakdown.labor;
  // Build the listed costs first, in breakdown order, so their shares can be shared out
  // across exactly the rows that will be drawn.
  const listed = [];
  for (const [key, value] of Object.entries(result.breakdown)) {
    if (key === 'maintenance') {
      if (historicalCosts > 0) listed.push(['historical', 'Costos históricos', historicalCosts]);
      // Labour is only listed when it is actually charged; an unused rate adds no row.
    } else if (key === 'workmanship' || key === 'packaging') {
      // Packaging follows labour: an unused box is no cost, so it earns no row.
      if (value > 0) listed.push([key, labels[key], value]);
    } else if (key !== 'labor') listed.push([key, labels[key], value]);
  }
  const portions = costShares(listed.map(([key, , value]) => [key, value]), result.totalCost);
  for (const [key, label, value] of listed) row(content, label, value, '', portions.get(key));
  // Shipping is never a cost and never carries the multiplier: it is reported beside the
  // costs, above the total it stays out of, and only when there is an amount to report.
  if (result.shippingAmount > 0) {
    const charged = result.shippingPaidByClient && result.clientTotal > 0;
    row(content, charged ? 'Envío (lo paga el cliente)' : 'Envío (solo referencia)', result.shippingAmount, 'reference-row');
  }
  row(content, 'Costo total', result.totalCost, 'cost-total');
  if (current.input.purpose === 'internal') {
    row(content, 'Gasto interno estimado', result.internalCost, 'expense-total');
  } else if (current.input.purpose === 'gift') {
    row(content, 'Costo de regalo estimado', result.giftCost, 'expense-total');
  } else {
    row(content, 'Precio base', result.basePrice);
    row(content, 'Descuento', result.discountAmount === 0 ? 0 : -result.discountAmount);
    row(content, 'Recargo', result.surchargeAmount);
    row(content, 'Precio final estimado', result.finalPrice, 'sale-total');
    // The final price is the price of the work; the client total adds the shipping it carries.
    if (result.clientTotal !== undefined) row(content, 'Total que paga el cliente', result.clientTotal, 'client-total');
    row(content, 'Ganancia estimada', result.commercialProfit);
  }
}
function renderHistory() {
  const list = document.querySelector('#history-list');
  const error = document.querySelector('#history-error');
  error.hidden = !historyError;
  error.textContent = historyError;
  list.replaceChildren();
  const records = historyRecords;
  if (!records.length) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = historyError ? 'El historial no está disponible.' : 'Todavía no guardaste cálculos. Puedes probar el formulario sin registrar nada.';
    list.append(empty);
  }
  for (const record of records) {
    const item = document.createElement('article');
    item.className = 'history-item';
    const description = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = record.title;
    const detail = document.createElement('p');
    detail.textContent = `${new Date(record.savedAt).toLocaleString('es-CL')} · ${record.form?.printerName || 'Sin perfil instalado · histórico'} · ${({ sale: 'Venta', internal: 'Uso interno', gift: 'Regalo' })[record.input.purpose]} · costo ${currency.format(record.result.totalCost)}${record.input.purpose === 'sale' ? ` · precio ${currency.format(record.result.finalPrice)}` : ''}`;
    description.append(title);
    if (record.number || Object.values(record.client || {}).some(Boolean)) {
      const identity = document.createElement('span');
      identity.className = 'history-identity';
      identity.textContent = [record.number, ...Object.values(record.client || {}).filter(Boolean)].filter(Boolean).join(' · ');
      description.append(identity);
    }
    description.append(detail);
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = 'Abrir copia';
    open.addEventListener('click', async () => {
      try {
      const saved = await repositories.quotes.get(record.id);
      if (!saved || !accessible) return;
      // A copy carries the original's values, so content alone would mistake it for a reprint.
      // It is a different quotation and must earn its own folio.
      registered = null;
      setClient(saved.client);
      // A record saved before workmanship, shipping or multi-filament existed must not
      // inherit the draft's values: the loop below assigns only the keys the record has.
      clearWorkmanship();
      clearShipping();
      clearFilaments();
      // The copy's own unit relabels the fields; its numbers are already in that unit.
      for (const [name, value] of Object.entries(saved.form || {})) {
        const field = form.elements.namedItem(name);
        if (field && name !== 'printerProfile') field.value = value;
      }
      restorePrinter(saved.form);
      // Keep a missing purchased identity explicit rather than silently selecting a fictitious bobina.
      const savedSpoolId = saved.form?.spoolId || saved.spoolId;
      pinnedSpool = historicalSpool(saved);
      if (savedSpoolId && !catalog.some((spool) => spool.id === savedSpoolId)) {
        const missing = document.createElement('option');
        missing.value = savedSpoolId;
        missing.textContent = `Bobina no disponible · ${savedSpoolId}`;
        spoolSelect.append(missing);
        spoolSelect.value = savedSpoolId;
      }
      // The loop cannot select a bobina the catalog no longer offers; restore it explicitly.
      for (const index of filamentIndexes) selectFilamentSpool(index, String(saved.form?.[`filamentSpoolId${index}`] ?? ''));
      form.elements.namedItem('calculationMode').value = saved.form?.calculationMode === 'reference' ? 'reference' : 'legacy';
      document.querySelector('#legacy-notice').hidden = saved.form?.calculationMode === 'reference';
      spoolPicker.sync();
      describeSpool();
      showTimeUnit();
      toggleMode();
      togglePurpose(false);
      render();
      document.querySelector('#feedback').textContent = `Copia abierta${saved.number ? ` de ${saved.number}` : ''}: editar no altera el registro guardado. Para guardar, crea otro cálculo de prueba.`;
      showView(0, true);
      } catch { document.querySelector('#history-error').hidden = false; document.querySelector('#history-error').textContent = 'No se pudo abrir la copia. Comprueba la conexión y recarga para reintentar.'; }
    });
    item.append(description, open);
    list.append(item);
  }
}
function toggleMode() {
  const reference = form.elements.namedItem('calculationMode').value === 'reference';
  document.querySelector('#reference-expenses').hidden = !reference;
  document.querySelector('#reference-multiplier').hidden = !reference;
  document.querySelector('#custom-multiplier').hidden = !reference || form.elements.namedItem('multiplierPreset').value !== 'custom';
  document.querySelector('#legacy-depreciation').hidden = reference;
  document.querySelector('#legacy-markup').hidden = reference;
  // Never offer an input whose value the legacy calculation would silently discard.
  document.querySelector('#workmanship-section').hidden = !reference;
  document.querySelector('#shipping-section').hidden = !reference;
  syncFilamentRows();
  render();
}
function togglePurpose(reset = true) {
  const purpose = form.elements.namedItem('purpose').value;
  const nonSale = purpose !== 'sale';
  if (nonSale && reset) {
    for (const name of ['markupPercent', 'discountValue', 'surchargeValue']) form.elements.namedItem(name).value = purpose === 'internal' ? '0' : '';
    for (const name of ['discountType', 'surchargeType']) form.elements.namedItem(name).value = 'percent';
  }
  commercial.disabled = nonSale;
  const note = document.querySelector('#internal-note');
  note.hidden = !nonSale;
  note.textContent = purpose === 'gift'
    ? 'Regalo: conserva el costo sin precio ni ganancia. Los ajustes comerciales se reinician al cambiar de propósito.'
    : 'Uso interno: sin precio de venta, ganancia ni ajustes comerciales. Los valores comerciales se reinician al cambiar de propósito.';
  render();
}
form.addEventListener('input', (event) => {
  document.querySelector('#feedback').textContent = '';
  render();
});
form.addEventListener('change', (event) => {
  if (event.target === spoolSelect) setSpool();
  if (event.target === printerSelect) {
    historicalCopy = false;
    const printer = settings.snapshot()?.printers.find((item) => item.id === printerSelect.value);
    if (printer) applyPrinter(printer);
  }
  if (event.target.name === 'workmanshipUnit') showTimeUnit({ convert: true });
  // Choosing the empty bobina empties the row, so the list and the add control follow it.
  if (filamentIndexes.some((index) => event.target.name === `filamentSpoolId${index}`)) syncFilamentRows();
  if (event.target.name === 'purpose') togglePurpose();
  if (event.target.name === 'multiplierPreset') toggleMode();
  render();
});
/**
 * The one save path: Guardar submits the form and the PDF button awaits the same call,
 * so a printed sheet is registered by exactly the logic, validation and error affordance
 * that saving already had. It answers with the outcome, or null when nothing was saved.
 */
async function saveQuote() {
  if (saving || !accessible) return null;
  render();
  const feedback = document.querySelector('#feedback');
  if (current.error || settings.error || !canSaveSpool()) { feedback.textContent = settings.error || 'Selecciona una bobina disponible antes de guardar.'; return null; }
  // Taken before the request, while the form still matches the calculation being saved: an edit
  // typed during the wait belongs to the next quotation, not to this record.
  const fingerprint = quoteFingerprint();
  const previous = registered;
  saving = true; render();
  try {
    // Refresh before saving: an edited active printer must not silently alter a draft.
    const latest = await repositories.printers.load();
    if (!historicalCopy && (JSON.stringify(latest) !== JSON.stringify(printerState) ||
        !latest.printers.some(printer => printer.id === pinnedPrinter?.id && JSON.stringify(printer) === JSON.stringify(pinnedPrinter)))) {
      throw new Error('La configuración de impresoras cambió; recarga antes de guardar.');
    }
    const source = repositories;
    const outcome = await source.quotes.save(current, clientValues());
    if (!accessible || repositories !== source) return null;
    // The quotation table has no UPDATE path, so an edited quotation cannot keep its folio and
    // be rewritten; it can only be registered anew. That is said out loud, because the owner
    // must never discover a second folio by surprise, and the first one is left untouched.
    const replaced = previous && previous.number !== outcome.record.number
      ? ` Cambió respecto de ${previous.number}, así que quedó registrada como una cotización nueva; ${previous.number} no se modificó.`
      : '';
    registered = { number: outcome.record.number, issuedAt: new Date(), fingerprint };
    feedback.textContent = `Cálculo guardado en tu cuenta. Número ${outcome.record.number}.${replaced}`;
    historyRecords = [outcome.record, ...historyRecords];
    renderHistory();
    try {
      const refreshed = await source.quotes.list();
      if (!accessible || repositories !== source) return null;
      historyRecords = refreshed; historyError = ''; renderHistory();
    } catch {
      if (accessible && repositories === source) {
        historyError = 'No se pudo actualizar el historial; recarga para reintentar.';
        feedback.textContent = `Cálculo guardado en tu cuenta. Número ${outcome.record.number}; no se pudo actualizar el historial. Recarga para reintentar.${replaced}`;
        renderHistory();
      }
    }
    return outcome;
  } catch (error) {
    if (accessible) {
      feedback.textContent = error.message || 'No se pudo guardar; comprueba la conexión y recarga.';
      const input = Object.values(clientFields).find(field => feedback.textContent.startsWith(field.labels[0].textContent));
      if (input) { showClient(true); input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', 'feedback'); input.focus(); }
    }
    return null;
  } finally { saving = false; render(); }
}
form.addEventListener('submit', (event) => {
  event.preventDefault();
  saveQuote();
});
document.querySelector('#start-current').addEventListener('click', () => {
  form.reset();
  registered = null;
  pinnedSpool = null;
  spoolPicker.sync();
  resetPrinter();
  setClient();
  form.elements.namedItem('calculationMode').value = 'reference';
  document.querySelector('#legacy-notice').hidden = true;
  document.querySelector('#feedback').textContent = '';
  setSpool();
  toggleMode();
  togglePurpose(false);
  showView(0, true);
});
function initializeDraft() {
  // Browser form restoration must not silently turn an ordinary reload into a historical calculation.
  registered = null;
  setClient();
  pinnedSpool = null;
  resetPrinter();
  form.elements.namedItem('calculationMode').value = 'reference';
  document.querySelector('#legacy-notice').hidden = true;
  setSpool();
  toggleMode();
  togglePurpose(false);
}
window.addEventListener('pageshow', (event) => {
  if (event.persisted) window.location.reload();
});
function clearAccount() {
  accessible = false; catalogRole = null; repositories = null; printerState = null; historyRecords = []; historyError = ''; settings.error = null;
  catalog = []; pinnedSpool = null; spoolSelect.replaceChildren(); spoolPicker.render([], true); printerSelect.replaceChildren(); pinnedPrinter = null;
  historicalCopy = false; registered = null; document.querySelector('#printer-name-current').textContent = '';
  setClient(); form.reset(); clearFilaments(); refreshFilamentOptions(); syncFilamentRows();
  document.querySelector('#result-content').replaceChildren(); showSectionAmounts(null);
  catalogError.hidden = true; catalogError.firstChild.textContent = '';
  document.querySelector('#history-list').replaceChildren();
  document.querySelector('#feedback').textContent = '';
  // No account, no quotation: the sheet must not keep the previous one's numbers on paper.
  current = undefined; renderQuoteSheet();
  document.querySelector('#print-note').hidden = true;
  renderHistory(); document.querySelector('#save').disabled = true;
  document.querySelector('#print-quote').disabled = true;
}
await protectPage({ onClear: clearAccount, onReady: async ({ client, session, access }, isCurrent) => {
  const source = createRemoteRepositories(client, session);
  try {
    const [printers, quotes, spools, profiles, brands] = await Promise.all([
      source.printers.load(), source.quotes.list(), source.purchases.listSpools(), source.spoolProfiles.listCatalog(), source.brands.listCatalog(),
    ]);
    if (!isCurrent()) return;
    repositories = source; catalogRole = access.role;
    printerState = printers; historyRecords = quotes;
    catalog = buildSpoolCatalog(spools, profiles, brands, [], session.user.id);
    spoolSelect.replaceChildren();
    for (const spool of orderSpoolsForDisplay(catalog)) spoolSelect.add(new Option(spool.label, spool.id));
    // The first catalog identity, not the display order, remains the default selection.
    if (catalog.length) spoolSelect.value = catalog[0].id;
    let remembered = null;
    try { remembered = sessionStorage.getItem(`calc3d-spool-selection:${session.user.id}`); } catch { /* Optional selection memory. */ }
    if (catalog.some(item => item.id === `profile:${remembered}`)) spoolSelect.value = `profile:${remembered}`;
    spoolPicker.render(orderSpoolsForDisplay(catalog), false);
    // The extra filament rows follow the same catalog, so they change with the account.
    refreshFilamentOptions();
    catalogError.hidden = true; settings.error = null; accessible = true;
    initializeDraft(); renderHistory();
  } catch {
    if (!isCurrent()) return;
    clearAccount(); settings.error = 'No se pudieron cargar datos remotos. Comprueba la conexión y recarga para reintentar.';
    catalogError.hidden = false; catalogError.firstChild.textContent = `${settings.error} `;
    render();
  }
} });
