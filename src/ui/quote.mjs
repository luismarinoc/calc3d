import { calculateQuote } from '../domain/costs.mjs';
import { calculateReferenceQuote } from '../domain/reference-costs.mjs';

// Invented demonstration material, not stock or a purchase.
export const demoSpools = [
  { id: 'demo-petg', label: 'PETG grafito · bobina ficticia A', purchasePrice: 21900, netWeightGrams: 1000 },
  { id: 'demo-pla', label: 'PLA arena · bobina ficticia B', purchasePrice: 18400, netWeightGrams: 1000 },
];

const requiredNumbers = new Set(['purchasePrice', 'netWeightGrams', 'grams', 'watts', 'electricityPricePerKwh']);

const fields = {
  purchasePrice: ['Precio de compra', 0], netWeightGrams: ['Peso neto', 0.000001],
  grams: ['Gramos consumidos', 0], hours: ['Horas', 0], minutes: ['Minutos', 0],
  watts: ['Potencia estimada', 0], electricityPricePerKwh: ['Tarifa eléctrica', 0],
  depreciationPerHour: ['Depreciación', 0], maintenancePerHour: ['Mantención', 0],
  laborMinutes: ['Tiempo de trabajo', 0], laborRatePerHour: ['Tarifa de trabajo', 0],
  extraProductionCost: ['Otros costos de producción', 0], markupPercent: ['Ganancia sobre costo', 0],
  discountValue: ['Descuento', 0], surchargeValue: ['Recargo', 0],
  postProcessingMinutes: ['Post-procesado', 0], packagingMinutes: ['Empaque', 0],
  customerSupportMinutes: ['Atención al cliente', 0], workmanshipRatePerHour: ['Tarifa por hora', 0],
  packagingCost: ['Caja y empaque', 0], shippingCost: ['Costo de envío', 0],
};

// Current itemised human time. The legacy integer calculator never knew these.
const workmanshipFields = ['postProcessingMinutes', 'packagingMinutes', 'customerSupportMinutes', 'workmanshipRatePerHour'];

// Packaging is a seller cost; shipping only ever reaches what the client pays. Legacy never knew either.
const shippingFields = ['packagingCost', 'shippingCost'];

// Multi-filament rows in a flat FormData. Row 1 is the existing `spoolId`/`grams` pair; rows 2 to 4 are
// the indexed fields `filamentSpoolId{n}`/`filamentGrams{n}`, the spool resolved against the same catalog
// `spoolId` uses. The domain list repeats row 1, so it is rebuilt from the already validated numbers
// instead of a separate field: the two can then never disagree. Reference mode only; legacy never knew them.
export const FILAMENT_LIMIT = 4;
export const filamentFields = Array.from({ length: FILAMENT_LIMIT - 1 },
  (_unused, offset) => [`filamentSpoolId${offset + 2}`, `filamentGrams${offset + 2}`]).flat();

// Optional catalog accepts validated purchased spools alongside demos; omitted calls retain legacy behavior.
export function evaluate(form, catalog = demoSpools) {
  const invalid = (error, field = null) => ({ input: null, result: null, error, field });
  const title = String(form.title ?? '').trim();
  if (!title) return invalid('Ingresa un nombre para el trabajo.', 'title');
  if (!catalog.some((spool) => spool.id === form.spoolId)) return invalid('Selecciona una bobina de prueba.', 'spoolId');
  if (!['sale', 'internal', 'gift'].includes(form.purpose)) return invalid('Selecciona Venta, Uso interno o Regalo.', 'purpose');
  const reference = form.calculationMode === 'reference';
  if (form.calculationMode !== undefined && !['legacy', 'reference'].includes(form.calculationMode)) return invalid('Selecciona un método de cálculo válido.', 'calculationMode');
  const numbers = {};
  let shippingPayer = 'reference';
  let filaments = null;
  for (const [key, [label, min]] of Object.entries(fields)) {
    if ((form.purpose !== 'sale' || reference) && key === 'markupPercent') continue;
    if (form.purpose === 'internal' && !reference && ['discountValue', 'surchargeValue'].includes(key)) continue;
    const raw = form[key];
    if (raw === undefined || String(raw).trim() === '') {
      if (requiredNumbers.has(key)) return invalid(`Ingresa un valor para ${label}.`, key);
      numbers[key] = 0;
      continue;
    }
    const number = Number(raw);
    if (!Number.isFinite(number) || number < min) return invalid(`${label} debe ser un número ${min > 0 ? 'mayor que cero' : 'no negativo'}.`, key);
    numbers[key] = number;
  }
  if (reference) {
    if (form.purpose !== 'sale' && (numbers.discountValue !== 0 || numbers.surchargeValue !== 0)) {
      return invalid(form.purpose === 'gift' ? 'El regalo no admite descuentos ni recargos.' : 'El trabajo interno no admite descuentos ni recargos.');
    }
    for (const [key, label, min] of [
      ['replacementCost', 'Costo de reposición', 0], ['replacementLifetimeHours', 'Vida útil de reposición', Number.MIN_VALUE],
      ['errorPercent', 'Imprevistos', 0],
    ]) {
      if (form[key] === undefined || String(form[key]).trim() === '') {
        if (min > 0) return invalid(`Ingresa un valor para ${label}.`, key);
        numbers[key] = 0;
        continue;
      }
      numbers[key] = Number(form[key]);
      if (!Number.isFinite(numbers[key]) || numbers[key] < min) return invalid(`${label} debe ser un número ${min > 0 ? 'mayor que cero' : 'no negativo'}.`, key);
    }
    if (form.purpose === 'sale') {
      const selected = String(form.multiplierPreset ?? '');
      if (!['2', '2.5', '3', '3.5', '4', '5', 'custom'].includes(selected)) return invalid('Selecciona un multiplicador válido.', 'multiplierPreset');
      const raw = selected === 'custom' ? form.customMultiplier : selected;
      if (raw === undefined || String(raw).trim() === '' || !Number.isFinite(Number(raw)) || Number(raw) <= 0) return invalid('El multiplicador debe ser un número mayor que cero.', selected === 'custom' ? 'customMultiplier' : 'multiplierPreset');
      numbers.multiplier = Number(raw);
    }
    // The unit only changes how the three times are typed. Whole minutes reach the domain and
    // the server either way, so the stored amount never depends on the selected unit.
    const unit = form.workmanshipUnit;
    if (unit !== undefined && String(unit) !== '' && !['minutes', 'hours'].includes(unit)) {
      return invalid('Selecciona minutos u horas para el tiempo de trabajo.', 'workmanshipUnit');
    }
    if (unit === 'hours') {
      for (const key of ['postProcessingMinutes', 'packagingMinutes', 'customerSupportMinutes']) {
        numbers[key] = Math.round(numbers[key] * 60);
      }
    }
    // An absent list leaves the single-spool path untouched, so a record saved before it keeps its shape.
    const extra = [];
    for (let index = 2; index <= FILAMENT_LIMIT; index += 1) {
      const spoolKey = `filamentSpoolId${index}`;
      const gramsKey = `filamentGrams${index}`;
      const chosen = form[spoolKey] === undefined ? '' : String(form[spoolKey]).trim();
      const rawGrams = form[gramsKey] === undefined ? '' : String(form[gramsKey]).trim();
      // A removed row leaves both fields empty and is skipped, so the rows need not be contiguous.
      if (chosen === '' && rawGrams === '') continue;
      const spool = catalog.find((candidate) => candidate.id === chosen);
      if (!spool || !Number.isFinite(Number(spool.purchasePrice)) || Number(spool.purchasePrice) < 0 ||
          !Number.isFinite(Number(spool.netWeightGrams)) || Number(spool.netWeightGrams) <= 0) {
        return invalid(`Selecciona una bobina para el filamento ${index}.`, spoolKey);
      }
      const extraGrams = rawGrams === '' ? 0 : Number(rawGrams);
      if (!Number.isFinite(extraGrams) || extraGrams < 0) {
        return invalid(`Gramos del filamento ${index} debe ser un número no negativo.`, gramsKey);
      }
      extra.push({ purchasePrice: Number(spool.purchasePrice), netWeightGrams: Number(spool.netWeightGrams), grams: extraGrams });
    }
    if (extra.length > 0) {
      filaments = [{ purchasePrice: numbers.purchasePrice, netWeightGrams: numbers.netWeightGrams, grams: numbers.grams }, ...extra];
    }
    // Exactly two modes; `Lo absorbo yo` was dropped because it collapsed onto `client` (Log L14).
    const payer = form.shippingPayer;
    if (payer !== undefined && String(payer) !== '') {
      if (!['reference', 'client'].includes(payer)) return invalid('Selecciona quién paga el envío.', 'shippingPayer');
      shippingPayer = payer;
    }
  }
  if (!Number.isSafeInteger(numbers.hours)) return invalid('Las horas deben ser un entero no negativo.', 'hours');
  if (!Number.isInteger(numbers.minutes) || numbers.minutes > 59) return invalid('Los minutos deben estar entre 0 y 59.', 'minutes');
  if (form.purpose === 'gift' && !reference && (numbers.discountValue !== 0 || numbers.surchargeValue !== 0)) {
    return invalid('El regalo no admite descuentos ni recargos.');
  }
  if (form.purpose === 'sale' && !['amount', 'percent'].includes(form.discountType)) return invalid('Selecciona monto o porcentaje para el descuento.', 'discountType');
  if (form.purpose === 'sale' && !['amount', 'percent'].includes(form.surchargeType)) return invalid('Selecciona monto o porcentaje para el recargo.', 'surchargeType');
  const input = {
    purpose: form.purpose,
    spool: { purchasePrice: numbers.purchasePrice, netWeightGrams: numbers.netWeightGrams },
    grams: numbers.grams, hours: numbers.hours, minutes: numbers.minutes,
    watts: numbers.watts, electricityPricePerKwh: numbers.electricityPricePerKwh,
    depreciationPerHour: numbers.depreciationPerHour, maintenancePerHour: numbers.maintenancePerHour,
    laborMinutes: numbers.laborMinutes, laborRatePerHour: numbers.laborRatePerHour,
    extraProductionCost: numbers.extraProductionCost,
    ...(reference ? {
      replacementCost: numbers.replacementCost, replacementLifetimeHours: numbers.replacementLifetimeHours,
      errorPercent: numbers.errorPercent, ...(form.purpose === 'sale' ? { multiplier: numbers.multiplier } : {}),
      ...Object.fromEntries(workmanshipFields.map((key) => [key, numbers[key]])),
      ...Object.fromEntries(shippingFields.map((key) => [key, numbers[key]])), shippingPayer,
      ...(filaments === null ? {} : { filaments }),
    } : { markupPercent: form.purpose === 'sale' ? numbers.markupPercent : 0 }),
  };
  if (form.purpose === 'sale') {
    input.discount = { type: form.discountType, value: numbers.discountValue };
    input.surcharge = { type: form.surchargeType, value: numbers.surchargeValue };
  }
  try {
    // The unchanged integer API knows only sale/internal; a gift uses its internal cost calculation.
    const result = reference ? calculateReferenceQuote(input) : calculateQuote(form.purpose === 'gift' ? { ...input, purpose: 'internal' } : input);
    return { title, spoolId: form.spoolId, form: { ...form }, input,
      result: form.purpose === 'gift' && !reference ? { ...result, internalCost: 0, giftCost: result.totalCost } : result,
      error: null, field: null };
  } catch (error) {
    return invalid(error.message);
  }
}
