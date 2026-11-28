import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateReferenceQuote } from '../src/domain/reference-costs.mjs';

// A job whose single filament costs exactly 2000, so the multi-colour sums stay readable.
const sale = () => ({ purpose: 'sale', spool: { purchasePrice: 20000, netWeightGrams: 1000 }, grams: 100,
  hours: 0, minutes: 0, watts: 0, electricityPricePerKwh: 0,
  replacementCost: 0, replacementLifetimeHours: 1, errorPercent: 0, multiplier: 2 });

// S7: a quotation saved before multi-filament existed has no list and must not change.
test('an absent filament list keeps the single-spool calculation exactly as it was', () => {
  const quoted = calculateReferenceQuote(sale());
  assert.equal(quoted.breakdown.material, 2000);
  assert.equal(quoted.totalCost, 2000);
  assert.equal(quoted.filamentGrams, 100);
});

// S4: the list carries every filament, including the first one.
test('a list of one matches the single spool it repeats', () => {
  const quoted = calculateReferenceQuote({ ...sale(),
    filaments: [{ purchasePrice: 20000, netWeightGrams: 1000, grams: 100 }] });
  assert.equal(quoted.breakdown.material, 2000);
  assert.equal(quoted.totalCost, 2000);
  assert.equal(quoted.filamentGrams, 100);
});

test('material is the sum of every filament, each at its own price per gram', () => {
  const quoted = calculateReferenceQuote({ ...sale(),
    filaments: [
      { purchasePrice: 20000, netWeightGrams: 1000, grams: 100 },
      { purchasePrice: 30000, netWeightGrams: 1000, grams: 50 },
    ] });
  // 100 g at 20 CLP/g plus 50 g at 30 CLP/g.
  assert.equal(quoted.breakdown.material, 3500);
  assert.equal(quoted.totalCost, 3500);
  assert.equal(quoted.filamentGrams, 150, 'the reported weight covers the whole job');
});

// The decision to repeat the first filament in the list leaves two places saying the same
// thing. They are never allowed to disagree: one truth, plus a check.
test('a list whose first entry contradicts the single spool is rejected', () => {
  for (const first of [
    { purchasePrice: 19999, netWeightGrams: 1000, grams: 100 },
    { purchasePrice: 20000, netWeightGrams: 999, grams: 100 },
    { purchasePrice: 20000, netWeightGrams: 1000, grams: 101 },
  ]) {
    assert.throws(() => calculateReferenceQuote({ ...sale(), filaments: [first] }),
      { name: 'TypeError' }, `first entry ${JSON.stringify(first)} must be rejected`);
  }
});

test('an empty list, a list beyond four filaments and a malformed entry are rejected', () => {
  const valid = { purchasePrice: 20000, netWeightGrams: 1000, grams: 100 };
  assert.throws(() => calculateReferenceQuote({ ...sale(), filaments: [] }), { name: 'TypeError' });
  assert.throws(() => calculateReferenceQuote({ ...sale(), filaments: {} }), { name: 'TypeError' });
  const five = [valid, ...Array.from({ length: 4 }, () => ({ purchasePrice: 1000, netWeightGrams: 1000, grams: 1 }))];
  assert.throws(() => calculateReferenceQuote({ ...sale(), filaments: five }), { name: 'TypeError' });
  // Four is the agreed ceiling and must still be accepted.
  const four = five.slice(0, 4);
  assert.equal(calculateReferenceQuote({ ...sale(), filaments: four }).breakdown.material, 2000 + 3);
  for (const broken of [{ purchasePrice: -1, netWeightGrams: 1000, grams: 1 },
    { purchasePrice: 1000, netWeightGrams: 0, grams: 1 },
    { purchasePrice: 1000, netWeightGrams: 1000, grams: -1 },
    { purchasePrice: 1000, netWeightGrams: 1000 }]) {
    assert.throws(() => calculateReferenceQuote({ ...sale(), filaments: [valid, broken] }),
      { name: 'TypeError' }, `entry ${JSON.stringify(broken)} must be rejected`);
  }
});

// The allowance covers material, so a second colour moves it like the first one does.
test('the allowance follows the whole material, not just the first filament', () => {
  const quoted = calculateReferenceQuote({ ...sale(), errorPercent: 10,
    filaments: [
      { purchasePrice: 20000, netWeightGrams: 1000, grams: 100 },
      { purchasePrice: 30000, netWeightGrams: 1000, grams: 50 },
    ] });
  assert.equal(quoted.breakdown.material, 3500);
  assert.equal(quoted.breakdown.allowance, 350);
});
