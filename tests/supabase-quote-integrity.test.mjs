import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { calculateQuote } from '../src/domain/costs.mjs';
import { calculateReferenceQuote } from '../src/domain/reference-costs.mjs';

const mutations = '202612030001_calc3d_quote_mutations.sql';
const paths = ['202610210001_calc3d_storage.sql', '202610210002_calc3d_invitations.sql', '202610260002_calc3d_quote_integrity.sql',
  '202611280001_calc3d_workmanship.sql', '202611280002_calc3d_shipping.sql',
  '202611280003_calc3d_filaments.sql'].map(name => resolve('supabase/migrations', name));
const owner = 'ab174a71-71c7-4cd7-8a4f-60ebd5f99fd6';
const member = '11111111-1111-4111-8111-111111111111';
function call(program, args) {
  const output = spawnSync(program, args, { encoding: 'utf8' });
  assert.equal(output.status, 0, `${program} exit=${output.status} stdout=${output.stdout} stderr=${output.stderr}`);
  return output.stdout;
}
const portAvailable = () => new Promise((resolvePort, reject) => {
  const server = createServer(); server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolvePort(port)); });
});
const input = { purpose: 'sale', spool: { purchasePrice: 22000, netWeightGrams: 1000 }, grams: 294,
  hours: 11, minutes: 0, watts: 130, electricityPricePerKwh: 230, depreciationPerHour: 3,
  maintenancePerHour: 2, laborMinutes: 24, laborRatePerHour: 200, extraProductionCost: 0.5,
  markupPercent: 35, discount: { type: 'percent', value: 5 }, surcharge: { type: 'amount', value: 100 } };
const reference = { ...input, replacementCost: 220000, replacementLifetimeHours: 4320, errorPercent: 5,
  multiplier: 2, discount: { type: 'percent', value: 10 }, surcharge: { type: 'percent', value: 5 } };
function expected(mode, source) {
  if (mode === 'reference') return calculateReferenceQuote(source);
  const result = calculateQuote(source.purpose === 'gift' ? { ...source, purpose: 'internal' } : source);
  return source.purpose === 'gift' ? { ...result, internalCost: 0, giftCost: result.totalCost } : result;
}
function payload(mode, source, result = expected(mode, source)) {
  return { title: 'Pieza', spoolId: 's1', client: { name: '', phone: '', email: '' },
    form: { purpose: source.purpose, ...(mode === 'reference' ? { calculationMode: mode } : {}) }, input: source, result };
}
const literal = value => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

test('public admission derives new quote totals from input and preserves historical snapshots', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calc3d-integrity-'));
  const data = join(root, 'data'); let started = false;
  try {
    call('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-instructions']);
    const port = await portAvailable();
    call('pg_ctl', ['-D', data, '-l', join(root, 'server.log'), '-o', `-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p ${port}`, '-w', 'start']);
    started = true;
    const psql = (sql, flags = []) => spawnSync('psql', ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', ...flags, '-c', sql], { encoding: 'utf8' });
    const ok = (sql, flags) => { const r = psql(sql, flags); assert.equal(r.status, 0, `exit=${r.status} stdout=${r.stdout} stderr=${r.stderr}`); assert.equal(r.stderr, ''); return r.stdout.trim().split('\n').at(-1); };
    ok(`create role anon nologin; create role authenticated nologin; create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      insert into auth.users values ('${owner}','admin@example.com',now()),('${member}','member@example.com',now());`);
    for (const migration of paths.slice(0, 2)) call('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-f', migration]);
    const auth = (id, sql) => `set role authenticated; set request.jwt.claim.sub = '${id}'; ${sql}`;
    ok(auth(owner, `select public.calc3d_invite_user('member@example.com');`));
    const historical = payload('legacy', { ...input, purpose: 'sale' }, { ...expected('legacy', input), totalCost: 12345 });
    // An existing result remains unchanged even though a later new-save path must derive its own values.
    ok(`insert into public.calc3d_quotes (owner_id,number,client,title,spool_id,form,input,result)
      values ('${owner}','COT-000099',${literal(historical.client)},'Old','s1',${literal(historical.form)},${literal(historical.input)},${literal(historical.result)});`);
    const baseline = ok(`select result::text from public.calc3d_quotes where number='COT-000099'`);
    const originalValid = payload('legacy', input);
    const previousCall = psql(auth(owner, `select result::text from public.calc3d_save_quote(${literal(originalValid)});`));
    assert.equal(previousCall.status, 0); assert.equal(previousCall.stderr, '');
    const previousResult = JSON.parse(previousCall.stdout.trim().split('\n').at(-1));
    const firstForged = payload('legacy', input, { ...expected('legacy', input),
      breakdown: { ...expected('legacy', input).breakdown, material: expected('legacy', input).breakdown.material + 1000 },
      totalCost: expected('legacy', input).totalCost + 1000,
      basePrice: expected('legacy', input).basePrice + 1000,
      finalPrice: expected('legacy', input).finalPrice + 1000 });
    call('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-f', paths[2]]);
    assert.equal(ok(`select result::text from public.calc3d_quotes where number='COT-000099'`), baseline);
    const currentCall = psql(auth(owner, `select result::text from public.calc3d_save_quote(${literal(originalValid)});`));
    assert.equal(currentCall.status, previousCall.status);
    assert.equal(currentCall.stdout, previousCall.stdout);
    assert.equal(currentCall.stderr, previousCall.stderr);
    assert.deepEqual(previousResult, expected('legacy', input));
    assert.deepEqual(JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(firstForged)});`))), expected('legacy', input),
      'public RPC must not store a forged yet internally consistent quote');
    // Additive promise: a reference quote accepted before the workmanship migration, with no workmanship key anywhere.
    const beforeSource = { ...reference, purpose: 'sale' };
    const beforeExpected = expected('reference', beforeSource);
    // The pre-migration server knew neither workmanship nor packaging nor the shipping fields.
    const beforeBreakdown = Object.fromEntries(Object.entries(beforeExpected.breakdown)
      .filter(([key]) => !['workmanship', 'packaging'].includes(key)));
    const beforeResult = Object.fromEntries(Object.entries({ ...beforeExpected, breakdown: beforeBreakdown })
      .filter(([key]) => !['shippingAmount', 'shippingPaidByClient', 'clientTotal', 'filamentGrams'].includes(key)));
    const beforePayload = payload('reference', beforeSource, { ...beforeExpected, breakdown: beforeBreakdown });
    const beforeSaved = JSON.parse(ok(auth(owner, `with saved as (select * from public.calc3d_save_quote(${literal(beforePayload)}))
      select jsonb_build_object('number', number, 'result', result)::text from saved;`)));
    assert.deepEqual(beforeSaved.result, beforeResult,
      'the pre-migration server derives a reference breakdown without workmanship, packaging or shipping');
    const beforeRow = ok(auth(owner, `select to_jsonb(q)::text from public.calc3d_quotes q where number='${beforeSaved.number}'`));
    call('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-f', paths[3]]);
    assert.equal(ok(auth(owner, `select to_jsonb(q)::text from public.calc3d_quotes q where number='${beforeSaved.number}'`)), beforeRow,
      'the workmanship migration must not rewrite or re-derive an already stored reference row');
    assert.equal(ok(`select result::text from public.calc3d_quotes where number='COT-000099'`), baseline);
    const afterSaved = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(beforePayload)});`)));
    assert.equal(afterSaved.breakdown.workmanship, 0, 'absent workmanship inputs default to zero');
    assert.deepEqual({ ...afterSaved, breakdown: Object.fromEntries(Object.entries(afterSaved.breakdown).filter(([key]) => key !== 'workmanship')) },
      beforeSaved.result, 'a payload without workmanship inputs keeps its pre-migration total and components');
    // Additive promise for shipping: the stored row and the same payload survive the next migration too.
    const preShippingRow = ok(auth(owner, `select to_jsonb(q)::text from public.calc3d_quotes q where number='${beforeSaved.number}'`));
    call('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-f', paths[4]]);
    assert.equal(ok(auth(owner, `select to_jsonb(q)::text from public.calc3d_quotes q where number='${beforeSaved.number}'`)), preShippingRow,
      'the shipping migration must not rewrite or re-derive an already stored reference row');
    assert.equal(ok(`select result::text from public.calc3d_quotes where number='COT-000099'`), baseline);
    const shippingSaved = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(beforePayload)});`)));
    assert.equal(shippingSaved.breakdown.packaging, 0, 'absent packaging input defaults to zero');
    assert.equal(shippingSaved.shippingAmount, 0);
    assert.equal(shippingSaved.shippingPaidByClient, false);
    assert.equal(shippingSaved.clientTotal, shippingSaved.finalPrice, 'with no shipping the client pays the work only');
    assert.equal(shippingSaved.totalCost, afterSaved.totalCost,
      'a payload without shipping inputs keeps the total it was stored with before the migration');
    assert.deepEqual(Object.fromEntries(Object.entries(shippingSaved.breakdown).filter(([key]) => key !== 'packaging')),
      afterSaved.breakdown, 'and keeps every component it was stored with');
    // Additive promise for the filament list: the stored row and the same payload survive this migration too.
    const preFilamentRow = ok(auth(owner, `select to_jsonb(q)::text from public.calc3d_quotes q where number='${beforeSaved.number}'`));
    call('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-f', paths[5]]);
    assert.equal(ok(auth(owner, `select to_jsonb(q)::text from public.calc3d_quotes q where number='${beforeSaved.number}'`)), preFilamentRow,
      'the filament migration must not rewrite or re-derive an already stored reference row');
    assert.equal(ok(`select result::text from public.calc3d_quotes where number='COT-000099'`), baseline);
    const filamentSaved = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(beforePayload)});`)));
    assert.equal(filamentSaved.filamentGrams, beforeSource.grams, 'an absent list reports the single spool weight');
    assert.equal(filamentSaved.totalCost, shippingSaved.totalCost,
      'a payload without a filament list keeps the total it was stored with before the migration');
    assert.deepEqual(filamentSaved.breakdown, shippingSaved.breakdown, 'and keeps every component it was stored with');
    assert.deepEqual(Object.fromEntries(Object.entries(filamentSaved).filter(([key]) => key !== 'filamentGrams')),
      shippingSaved, 'and gains nothing but the derived weight');
    const check = resolve('supabase/tests/quote-integrity.sql');
    call('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-f', check]);
    for (const mode of ['legacy', 'reference']) for (const purpose of ['sale', 'internal', 'gift']) {
      const source = { ...(mode === 'legacy' ? input : reference), purpose };
      if (purpose !== 'sale') { delete source.discount; delete source.surcharge; delete source.multiplier; }
      if (mode === 'legacy') { delete source.replacementCost; delete source.replacementLifetimeHours; delete source.errorPercent; }
      const correct = expected(mode, source);
      const forged = { ...correct, totalCost: Number((correct.totalCost + 1000).toFixed(2)),
        breakdown: { ...correct.breakdown, material: Number((correct.breakdown.material + 1000).toFixed(2)) } };
      const saved = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(payload(mode, source, forged))});`)));
      assert.deepEqual(saved, correct, `${mode}/${purpose} must ignore forged result`);
      assert.equal(ok(auth(owner, `select result::text from public.calc3d_quotes where number='COT-000099'`)), baseline);
    }
    // Reference workmanship is derived from the minute inputs and never taken from the payload.
    const workmanshipSource = { ...reference, purpose: 'sale', postProcessingMinutes: 25,
      packagingMinutes: 10, customerSupportMinutes: 5, workmanshipRatePerHour: 4500 };
    const workmanshipCorrect = expected('reference', workmanshipSource);
    const workmanshipSaved = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(payload('reference', workmanshipSource,
      { ...workmanshipCorrect, totalCost: Number((workmanshipCorrect.totalCost + 1000).toFixed(2)),
        breakdown: { ...workmanshipCorrect.breakdown, workmanship: Number((workmanshipCorrect.breakdown.workmanship + 1000).toFixed(2)) } }))});`)));
    assert.deepEqual(workmanshipSaved, workmanshipCorrect, 'reference workmanship must be recomputed server-side');
    assert.equal(workmanshipSaved.breakdown.workmanship, 3000);
    assert.equal(workmanshipSaved.breakdown.allowance, beforeSaved.result.breakdown.allowance,
      'workmanship must stay outside the allowance base');
    // Packaging and shipping are derived from the inputs; a forged shipping result is discarded.
    const shippingSource = { ...workmanshipSource, packagingCost: 800, shippingCost: 4500, shippingPayer: 'client' };
    const shippingCorrect = expected('reference', shippingSource);
    const shippingDerived = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(payload('reference', shippingSource,
      { ...shippingCorrect, shippingAmount: 1, shippingPaidByClient: false, clientTotal: 7,
        breakdown: { ...shippingCorrect.breakdown, packaging: 0 } }))});`)));
    assert.deepEqual(shippingDerived, shippingCorrect, 'reference packaging and shipping must be recomputed server-side');
    assert.equal(shippingDerived.breakdown.packaging, 800);
    assert.equal(shippingDerived.clientTotal, Number((shippingDerived.finalPrice + 4500).toFixed(2)));
    assert.equal(shippingDerived.commercialProfit, Number((shippingDerived.finalPrice - shippingDerived.totalCost).toFixed(2)),
      'shipping must not inflate the profit');
    assert.equal(shippingDerived.breakdown.allowance, beforeSaved.result.breakdown.allowance,
      'packaging must stay outside the allowance base');
    // The multi-filament list is summed server-side; a forged material and weight are discarded.
    const filamentSource = { ...shippingSource, filaments: [
      { purchasePrice: shippingSource.spool.purchasePrice, netWeightGrams: shippingSource.spool.netWeightGrams, grams: shippingSource.grams },
      { purchasePrice: 30000, netWeightGrams: 1000, grams: 50 }] };
    const filamentCorrect = expected('reference', filamentSource);
    const filamentDerived = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(payload('reference', filamentSource,
      { ...filamentCorrect, filamentGrams: 1,
        breakdown: { ...filamentCorrect.breakdown, material: shippingCorrect.breakdown.material } }))});`)));
    assert.deepEqual(filamentDerived, filamentCorrect, 'reference material must be recomputed from the whole list');
    assert.equal(filamentDerived.filamentGrams, shippingSource.grams + 50);
    assert.equal(filamentDerived.breakdown.material,
      Number((shippingCorrect.breakdown.material + 1500).toFixed(2)), '50 g at 30 CLP/g on top of the first spool');
    assert.equal(filamentDerived.breakdown.allowance,
      Number((shippingDerived.breakdown.allowance + 1500 * reference.errorPercent / 100).toFixed(2)),
      'the allowance follows the whole material, moving with the second filament');
    // The list repeats the single spool, so a first entry that contradicts it is refused, not silently preferred.
    for (const first of [{ purchasePrice: 22001, netWeightGrams: 1000, grams: 294 },
      { purchasePrice: 22000, netWeightGrams: 999, grams: 294 },
      { purchasePrice: 22000, netWeightGrams: 1000, grams: 295 }]) {
      const contradicting = psql(auth(owner, `select result::text from public.calc3d_save_quote(${literal(payload('reference',
        { ...filamentSource, filaments: [first, filamentSource.filaments[1]] }, filamentCorrect))});`));
      assert.notEqual(contradicting.status, 0, `first entry ${JSON.stringify(first)} must be rejected`);
      assert.match(contradicting.stderr, /Invalid quote input/);
    }
    // Legacy mode gains no input: the workmanship keys are ignored there exactly as before the migration.
    const legacyWithWorkmanship = payload('legacy', { ...input, postProcessingMinutes: 25,
      packagingMinutes: 10, customerSupportMinutes: 5, workmanshipRatePerHour: 4500 }, expected('legacy', input));
    assert.deepEqual(JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(legacyWithWorkmanship)});`))),
      previousResult, 'legacy saves must keep their pre-migration result and gain no workmanship key');
    // Legacy mode gains no shipping input either: the keys are ignored exactly as before the migration.
    const legacyWithShipping = payload('legacy', { ...input, packagingCost: 800, shippingCost: 4500,
      shippingPayer: 'client' }, expected('legacy', input));
    const legacySaved = JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(legacyWithShipping)});`)));
    assert.deepEqual(legacySaved, previousResult, 'legacy saves must gain no packaging, shipping or clientTotal');
    // Legacy mode gains no filament list either: the key is ignored exactly as before the migration.
    const legacyWithFilaments = payload('legacy', { ...input,
      filaments: [{ purchasePrice: 1, netWeightGrams: 1, grams: 9999 }] }, expected('legacy', input));
    assert.deepEqual(JSON.parse(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(legacyWithFilaments)});`))),
      previousResult, 'legacy saves must gain no filamentGrams and keep their single-spool material');
    // Existing method with omitted mode, accepted by original clients, remains unchanged.
    const valid = payload('legacy', input);
    assert.deepEqual(JSON.parse(ok(auth(member, `select result::text from public.calc3d_save_quote(${literal(valid)});`))), valid.result);
    assert.equal(ok(auth(owner, 'select next_number from public.calc3d_quote_counters')), '31');
    assert.equal(ok(auth(member, 'select next_number from public.calc3d_quote_counters')), '2');
  } finally {
    if (started) call('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(root, { recursive: true, force: true });
  }
});

// S7/S8: the controlled update and delete paths, over the whole migration history in deployment
// order. A quotation stored before the mutation migration keeps every value it had: the two new
// columns are added, nothing is re-derived, and the unchanged insert path is compared across it.
test('quote mutation RPCs update and delete without widening writes or rewriting stored quotations', async () => {
  const root = mkdtempSync(join(tmpdir(), 'calc3d-quote-mutations-'));
  const data = join(root, 'data'); let started = false;
  try {
    call('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '--no-instructions']);
    const port = await portAvailable();
    call('pg_ctl', ['-D', data, '-l', join(root, 'server.log'), '-o', `-c listen_addresses=127.0.0.1 -c unix_socket_directories='' -p ${port}`, '-w', 'start']);
    started = true;
    const base = ['-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose',
      '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres'];
    const psql = sql => spawnSync('psql', [...base, '-c', sql], { encoding: 'utf8' });
    const ok = sql => { const r = psql(sql); assert.equal(r.status, 0, `exit=${r.status} stdout=${r.stdout} stderr=${r.stderr}`); return r.stdout.trim().split('\n').at(-1); };
    const file = path => call('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-f', path]);
    const failure = sql => {
      const r = psql(sql);
      assert.notEqual(r.status, 0, `expected a failure: ${r.stdout}`);
      const parsed = r.stderr.match(/ERROR:\s+([0-9A-Z]{5}): ([^\n]+)/);
      assert.ok(parsed, `unexpected failure shape: ${r.stderr}`);
      return { state: parsed[1], message: parsed[2] };
    };
    const auth = (id, sql) => `set role authenticated; set request.jwt.claim.sub = '${id}'; ${sql}`;
    ok(`create role anon nologin; create role authenticated nologin; create role service_role nologin;
      create schema auth;
      create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      insert into auth.users values ('${owner}','admin@example.com',now()),('${member}','member@example.com',now()),
        ('22222222-2222-4222-8222-222222222222','outside@example.com',now());`);
    const history = readdirSync(resolve('supabase/migrations')).filter(name => name.endsWith('.sql')).sort();
    assert.ok(history.includes(mutations), 'the quote mutation migration must ship with the suite');
    for (const name of history.filter(name => name !== mutations)) file(resolve('supabase/migrations', name));
    ok(auth(owner, `select public.calc3d_invite_user('member@example.com');`));
    ok(auth(member, `select public.calc3d_claim_invitation();`));
    // A quotation that exists before the migration, plus the insert path's own pre-migration behaviour.
    const valid = payload('legacy', input);
    const stored = JSON.parse(ok(auth(owner, `with saved as (select * from public.calc3d_save_quote(${literal(valid)}))
      select to_jsonb(saved)::text from saved;`)));
    const row = () => ok(auth(owner, `select to_jsonb(q)::text from public.calc3d_quotes q where q.number = '${stored.number}'`));
    const beforeRow = row();
    const beforeSave = ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(valid)});`));
    const beforeCounter = Number(ok(auth(owner, `select next_number from public.calc3d_quote_counters where owner_id = '${owner}'`)));
    const beforeRejections = [`'{}'::jsonb`, literal({ ...valid, title: '' }), literal({ ...valid, input: { ...input, grams: 'x' } })]
      .map(argument => failure(auth(owner, `select public.calc3d_save_quote(${argument});`)));
    file(resolve('supabase/migrations', mutations));
    assert.equal(ok(auth(owner, `select (to_jsonb(q) - 'updated_at' - 'revision')::text from public.calc3d_quotes q where q.number = '${stored.number}'`)),
      beforeRow, 'the mutation migration must not rewrite or re-derive an already stored quotation');
    assert.equal(ok(auth(owner, `select coalesce(q.updated_at::text, 'null') || '|' || q.revision from public.calc3d_quotes q where q.number = '${stored.number}'`)),
      'null|1', 'a quotation that was never modified keeps a null updated_at at revision 1');
    // Differential on the untouched insert path: same result, same counter step, same rejections.
    assert.equal(ok(auth(owner, `select result::text from public.calc3d_save_quote(${literal(valid)});`)), beforeSave);
    assert.equal(Number(ok(auth(owner, `select next_number from public.calc3d_quote_counters where owner_id = '${owner}'`))), beforeCounter + 1);
    assert.deepEqual([`'{}'::jsonb`, literal({ ...valid, title: '' }), literal({ ...valid, input: { ...input, grams: 'x' } })]
      .map(argument => failure(auth(owner, `select public.calc3d_save_quote(${argument});`))), beforeRejections,
      'the insert path must reject the same payloads with the same SQLSTATE and message');
    file(resolve('supabase/tests/quote-mutations.sql'));
  } finally {
    if (started) call('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
    rmSync(root, { recursive: true, force: true });
  }
});
