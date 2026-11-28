import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateReferenceQuote } from '../src/domain/reference-costs.mjs';
import { evaluate } from '../src/ui/quote.mjs';

const base = { purpose: 'internal', spool: { purchasePrice: 22000, netWeightGrams: 1000 },
  grams: 294, hours: 11, minutes: 0, watts: 130, electricityPricePerKwh: 230,
  maintenancePerHour: 0, laborMinutes: 0, laborRatePerHour: 0, extraProductionCost: 0,
  replacementCost: 220000, replacementLifetimeHours: 4320, errorPercent: 5 };
const catalog = [{ id: 'demo-pla', label: 'x', purchasePrice: 18400, netWeightGrams: 1000 }];
// app.mjs injects the selected spool's price and weight into the form before evaluating.
const form = { title: 'P', spoolId: 'demo-pla', purpose: 'sale', calculationMode: 'reference',
  purchasePrice: '18400', netWeightGrams: '1000',
  grams: '10', hours: '1', minutes: '0', watts: '100', electricityPricePerKwh: '100',
  replacementCost: '1000', replacementLifetimeHours: '100', errorPercent: '5',
  multiplierPreset: '2', discountType: 'percent', surchargeType: 'percent' };

// S2: a rate of 0 yields no workmanship cost, whatever the minutes.
test('workmanship is zero without an hourly rate', () => {
  const r = calculateReferenceQuote({ ...base, postProcessingMinutes: 30,
    packagingMinutes: 10, customerSupportMinutes: 5, workmanshipRatePerHour: 0 });
  assert.equal(r.breakdown.workmanship, 0);
});

// S5/S2: the allowance base excludes human time.
test('allowance never reacts to workmanship', () => {
  const without = calculateReferenceQuote({ ...base, workmanshipRatePerHour: 0 });
  const withTime = calculateReferenceQuote({ ...base, postProcessingMinutes: 600,
    packagingMinutes: 0, customerSupportMinutes: 0, workmanshipRatePerHour: 5000 });
  assert.equal(withTime.breakdown.allowance, without.breakdown.allowance);
  assert.equal(withTime.breakdown.workmanship, 50000);
  assert.equal(withTime.totalCost, Number((without.totalCost + 50000).toFixed(2)));
});

// S2: the three minute fields are summed before dividing by 60; the total rounds once.
test('workmanship sums the three minute fields before rounding', () => {
  const r = calculateReferenceQuote({ ...base, postProcessingMinutes: 7.5,
    packagingMinutes: 0.25, customerSupportMinutes: 1.1, workmanshipRatePerHour: 3333 });
  assert.equal(r.breakdown.workmanship, 491.62);
});

// S2/S7: empty, absent and explicit-null entries all normalise to the number 0, never to
// null, so the hardened SQL validator cannot reject a payload this client produces.
test('every empty workmanship entry path sends numeric zero', () => {
  for (const patch of [{ postProcessingMinutes: '', packagingMinutes: '',
      customerSupportMinutes: '', workmanshipRatePerHour: '' }, {},
      { postProcessingMinutes: null }]) {
    const evaluated = evaluate({ ...form, ...patch }, catalog);
    assert.equal(evaluated.error, null);
    for (const key of ['postProcessingMinutes', 'packagingMinutes',
        'customerSupportMinutes', 'workmanshipRatePerHour']) {
      assert.equal(typeof evaluated.input[key], 'number', `${key} must be a number`);
      assert.equal(evaluated.input[key], 0);
    }
    assert.equal(evaluated.result.breakdown.workmanship, 0);
  }
});

// S2: the unit selector only changes how the three numbers are typed. The domain and the
// server always receive whole minutes, so the stored amount is never unit-dependent.
test('the hours unit becomes whole minutes before costing', () => {
  const evaluated = evaluate({ ...form, workmanshipUnit: 'hours', workmanshipRatePerHour: '6000',
    postProcessingMinutes: '0.5', packagingMinutes: '0.25', customerSupportMinutes: '0' }, catalog);
  assert.equal(evaluated.error, null);
  assert.equal(evaluated.input.postProcessingMinutes, 30);
  assert.equal(evaluated.input.packagingMinutes, 15);
  assert.equal(evaluated.result.breakdown.workmanship, 4500);
});

test('a fractional hour rounds to the minute, keeping the client and the server in step', () => {
  const evaluated = evaluate({ ...form, workmanshipUnit: 'hours', workmanshipRatePerHour: '6000',
    postProcessingMinutes: '0.33', packagingMinutes: '0', customerSupportMinutes: '0' }, catalog);
  assert.equal(evaluated.input.postProcessingMinutes, 20);
  assert.ok(Number.isInteger(evaluated.input.postProcessingMinutes));
});

test('minutes stay the default unit and are never converted', () => {
  for (const patch of [{}, { workmanshipUnit: 'minutes' }]) {
    const evaluated = evaluate({ ...form, ...patch, workmanshipRatePerHour: '6000',
      postProcessingMinutes: '30', packagingMinutes: '0', customerSupportMinutes: '0' }, catalog);
    assert.equal(evaluated.input.postProcessingMinutes, 30);
    assert.equal(evaluated.result.breakdown.workmanship, 3000);
  }
});

test('an unknown unit is rejected instead of silently costing minutes', () => {
  assert.equal(evaluate({ ...form, workmanshipUnit: 'days' }, catalog).field, 'workmanshipUnit');
});

// S2: the client rejects the shapes the SQL validator now refuses, before any request.
test('negative rate and non-numeric minutes are blocked before the request', () => {
  assert.equal(evaluate({ ...form, workmanshipRatePerHour: '-1' }, catalog).field,
    'workmanshipRatePerHour');
  assert.equal(evaluate({ ...form, postProcessingMinutes: 'abc' }, catalog).field,
    'postProcessingMinutes');
});

// S7/L8: legacy mode gains no workmanship key in its input or in its saved form snapshot.
test('legacy payload carries no workmanship key', () => {
  const evaluated = evaluate({ ...form, calculationMode: 'legacy', markupPercent: '35',
    postProcessingMinutes: '25', packagingMinutes: '10',
    customerSupportMinutes: '5', workmanshipRatePerHour: '4500' }, catalog);
  assert.equal(evaluated.error, null);
  for (const key of ['postProcessingMinutes', 'packagingMinutes',
      'customerSupportMinutes', 'workmanshipRatePerHour']) {
    assert.ok(!(key in evaluated.input), `${key} must stay out of a legacy input`);
  }
  assert.ok(!('workmanship' in evaluated.result.breakdown));
});
