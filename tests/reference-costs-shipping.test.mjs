import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateReferenceQuote } from '../src/domain/reference-costs.mjs';

// A sale whose cost is round, so the shipping arithmetic stays readable: material 2000.
const sale = () => ({ purpose: 'sale', spool: { purchasePrice: 20000, netWeightGrams: 1000 }, grams: 100,
  hours: 0, minutes: 0, watts: 0, electricityPricePerKwh: 0,
  replacementCost: 0, replacementLifetimeHours: 1, errorPercent: 0, multiplier: 2 });

// S3: packaging is the seller's cost like any other, so the multiplier applies to it.
test('packaging is a cost and carries the sale multiplier', () => {
  const plain = calculateReferenceQuote(sale());
  assert.equal(plain.breakdown.packaging, 0);
  assert.equal(plain.totalCost, 2000);
  assert.equal(plain.finalPrice, 4000);

  const packed = calculateReferenceQuote({ ...sale(), packagingCost: 800 });
  assert.equal(packed.breakdown.packaging, 800);
  assert.equal(packed.totalCost, 2800);
  assert.equal(packed.finalPrice, 5600);
  assert.equal(packed.commercialProfit, 2800);
});

// S3: shipping never enters the cost and never carries the multiplier.
test('reference shipping affects no total and is reported on its own', () => {
  const quoted = calculateReferenceQuote({ ...sale(), shippingCost: 4500, shippingPayer: 'reference' });
  assert.equal(quoted.shippingAmount, 4500);
  assert.equal(quoted.shippingPaidByClient, false);
  assert.equal(quoted.totalCost, 2000, 'shipping is not a cost');
  assert.equal(quoted.finalPrice, 4000, 'shipping does not reach the price');
  assert.equal(quoted.clientTotal, 4000, 'the client pays the work only');
  assert.equal(quoted.commercialProfit, 2000);
});

test('shipping paid by the client is passed through without margin', () => {
  const quoted = calculateReferenceQuote({ ...sale(), shippingCost: 4500, shippingPayer: 'client' });
  assert.equal(quoted.shippingAmount, 4500);
  assert.equal(quoted.shippingPaidByClient, true);
  assert.equal(quoted.totalCost, 2000);
  // The work keeps its own price; shipping is added after the multiplier, so it earns nothing.
  assert.equal(quoted.finalPrice, 4000);
  assert.equal(quoted.clientTotal, 8500);
  assert.equal(quoted.commercialProfit, 2000, 'shipping must not inflate the profit');
});

// S3: the selector has exactly two modes. The artboard's third one was dropped (Log L14).
test('an unknown shipping payer is rejected, and absorbing is not a mode', () => {
  for (const payer of ['seller', 'absorb', '', 'Lo absorbo yo']) {
    assert.throws(() => calculateReferenceQuote({ ...sale(), shippingCost: 10, shippingPayer: payer }),
      { name: 'TypeError' }, `payer ${payer} must be rejected`);
  }
});

// S7: a quotation saved before shipping existed keeps its totals untouched.
test('omitted shipping and packaging leave an existing quotation unchanged', () => {
  const before = calculateReferenceQuote(sale());
  assert.equal(before.breakdown.packaging, 0);
  assert.equal(before.shippingAmount, 0);
  assert.equal(before.shippingPaidByClient, false);
  assert.equal(before.clientTotal, before.finalPrice);
});

// Shipping is informative for work that is never sold; there is no client paying it.
test('internal and gift work report shipping without ever charging it', () => {
  for (const purpose of ['internal', 'gift']) {
    const quoted = calculateReferenceQuote({ ...sale(), purpose, multiplier: undefined,
      packagingCost: 800, shippingCost: 4500, shippingPayer: 'client' });
    assert.equal(quoted.breakdown.packaging, 800, 'packaging is still a real cost');
    assert.equal(quoted.totalCost, 2800);
    assert.equal(quoted.shippingAmount, 4500);
    assert.equal(quoted.clientTotal, 0, 'nobody is buying it');
    assert.equal(quoted.finalPrice, 0);
  }
});
