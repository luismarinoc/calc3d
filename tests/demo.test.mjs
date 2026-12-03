import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoHistory } from '../src/data/demo.mjs';
import { evaluate } from '../src/ui/quote.mjs';

const form = { title: 'Prueba', purpose: 'internal', spoolId: 'demo-petg', purchasePrice: '21900', netWeightGrams: '1000', grams: '50', hours: '1', minutes: '0', watts: '200', electricityPricePerKwh: '200' };
// The history key is the one `inspect` reports; the adapter also keeps its consumed-folio
// watermark beside it, so this double addresses storage by key instead of holding one value.
const HISTORY = 'calc3d.demo.quotes.v1';
const memory = (initial = null) => {
  const store = new Map(initial === null ? [] : [[HISTORY, initial]]);
  let writes = 0;
  return { getItem: (key) => store.has(key) ? store.get(key) : null,
    setItem: (key, value) => { store.set(key, value); writes++; },
    inspect: () => ({ raw: store.has(HISTORY) ? store.get(HISTORY) : null, writes }) };
};

test('evaluation and edits do not persist; explicit save snapshots independently and reopen does not overwrite', () => {
  const storage = memory();
  const history = createDemoHistory(storage, { now: () => new Date('2025-03-01T12:00:00.000Z'), id: () => 'unique-1' });
  const candidate = evaluate(form);
  assert.deepEqual(history.list(), []);
  assert.equal(storage.inspect().writes, 0);
  const saved = history.save(candidate);
  assert.equal(saved.ok, true);
  assert.equal(saved.record.savedAt, '2025-03-01T12:00:00.000Z');
  assert.equal(saved.record.spoolId, 'demo-petg');
  assert.equal(storage.inspect().writes, 1);
  const edited = evaluate({ ...form, grams: '300', purchasePrice: '50000' });
  assert.equal(edited.error, null);
  assert.equal(history.list()[0].result.totalCost, candidate.result.totalCost);
  assert.equal(history.get('unique-1').input.grams, 50);
  assert.equal(storage.inspect().writes, 1);
  assert.deepEqual(history.get('unique-1'), saved.record);
});

test('rejected or invalid save leaves stored data and write count unchanged', () => {
  const storage = memory();
  const history = createDemoHistory(storage);
  const failure = history.save(evaluate({ ...form, grams: '' }));
  assert.deepEqual(failure, { ok: false, error: 'No se puede guardar un cálculo inválido.' });
  assert.deepEqual(storage.inspect(), { raw: null, writes: 0 });
});

test('corrupt storage is not overwritten; unavailable reads and failed writes do not claim saving', () => {
  const corrupt = memory('{bad');
  const history = createDemoHistory(corrupt);
  assert.equal(history.list().length, 0);
  assert.equal(history.error, 'El historial de prueba no se puede leer; no se modificaron sus datos.');
  assert.equal(history.save(evaluate(form)).ok, false);
  assert.deepEqual(corrupt.inspect(), { raw: '{bad', writes: 0 });
  const unavailable = createDemoHistory({ getItem: () => { throw Error('denied'); }, setItem: () => {} });
  assert.equal(unavailable.save(evaluate(form)).ok, false);
  const fail = createDemoHistory({ getItem: () => null, setItem: () => { throw Error('quota'); } });
  assert.deepEqual(fail.save(evaluate(form)), { ok: false, error: 'No se pudo guardar en este navegador; el cálculo no quedó registrado.' });
  assert.deepEqual(fail.list(), []);
});

test('an update keeps folio, issue date and identifier, records the modification and refuses a stale revision', () => {
  const storage = memory();
  let moment = '2026-03-01T10:00:00.000Z';
  const history = createDemoHistory(storage, { now: () => new Date(moment), id: () => 'unique-1' });
  const saved = history.save(evaluate(form)).record;
  assert.deepEqual([saved.revision, saved.updatedAt], [1, null]);
  const edited = evaluate({ ...form, grams: '300' });
  const before = storage.inspect();
  assert.deepEqual(history.update(saved.id, 5, edited), { ok: false, error: 'La cotización cambió; recarga antes de guardar.' });
  assert.deepEqual(history.update('unknown', 1, edited), { ok: false, error: 'La cotización cambió; recarga antes de guardar.' });
  assert.deepEqual(history.update(saved.id, 1, evaluate({ ...form, grams: '' })), { ok: false, error: 'No se puede guardar un cálculo inválido.' });
  assert.deepEqual(history.remove(saved.id, 5), { ok: false, error: 'La cotización cambió; recarga antes de guardar.' });
  assert.deepEqual(storage.inspect(), before, 'a rejected mutation leaves the stored history byte-identical');
  moment = '2026-03-02T11:22:33.000Z';
  const updated = history.update(saved.id, 1, edited, { name: ' Ana ' }).record;
  assert.deepEqual([updated.id, updated.number, updated.savedAt], [saved.id, saved.number, saved.savedAt]);
  assert.equal(updated.revision, 2);
  assert.equal(updated.updatedAt, '2026-03-02T11:22:33.000Z');
  assert.equal(updated.client.name, 'Ana');
  assert.notEqual(updated.result.totalCost, saved.result.totalCost);
  assert.deepEqual(history.get(saved.id), updated);
  assert.deepEqual(history.update(saved.id, 1, edited), { ok: false, error: 'La cotización cambió; recarga antes de guardar.' });
});

test('a deleted folio stays consumed, in this session and after reopening the browser', () => {
  const storage = memory();
  let clock = 0;
  const open = () => createDemoHistory(storage, { now: () => new Date(Date.UTC(2026, 2, 1, 0, 0, ++clock)), id: () => `id-${clock}` });
  const session = open();
  assert.equal(session.save(evaluate(form)).record.number, 'COT-000001');
  const second = session.save(evaluate(form)).record;
  assert.equal(second.number, 'COT-000002');
  assert.equal(session.remove(second.id, 1).record.number, 'COT-000002');
  assert.deepEqual(session.list().map((item) => item.number), ['COT-000001']);
  assert.equal(session.save(evaluate(form)).record.number, 'COT-000003', 'a deleted folio is never reused');
  const other = memory();
  const first = createDemoHistory(other, { now: () => new Date('2026-03-01T00:00:00.000Z'), id: () => 'a' });
  assert.equal(first.save(evaluate(form)).record.number, 'COT-000001');
  const removable = createDemoHistory(other, { now: () => new Date('2026-03-01T00:00:01.000Z'), id: () => 'b' }).save(evaluate(form)).record;
  assert.equal(removable.number, 'COT-000002');
  assert.equal(createDemoHistory(other).remove(removable.id, 1).ok, true);
  const reopened = createDemoHistory(other, { now: () => new Date('2026-03-01T00:00:02.000Z'), id: () => 'c' });
  assert.deepEqual(reopened.list().map((item) => item.number), ['COT-000001']);
  assert.equal(reopened.save(evaluate(form)).record.number, 'COT-000003', 'a reload must not hand the consumed folio back');
});

test('records stored before the update path read back as revision 1 without a modification date', () => {
  const legacy = { id: 'old', savedAt: '2026-01-01T00:00:00.000Z', number: 'COT-000007',
    client: { name: '', phone: '', email: '' }, title: 'Vieja', spoolId: 'demo-petg',
    form: { purpose: 'internal' }, input: { purpose: 'internal', grams: 1 }, result: { totalCost: 1, finalPrice: 0 } };
  const storage = memory(JSON.stringify([legacy]));
  const history = createDemoHistory(storage, { now: () => new Date('2026-04-01T00:00:00.000Z'), id: () => 'new-1' });
  assert.equal(history.error, null);
  assert.deepEqual(history.list(), [{ ...legacy, updatedAt: null, revision: 1 }]);
  const updated = history.update('old', 1, evaluate(form)).record;
  assert.deepEqual([updated.number, updated.savedAt, updated.revision, updated.updatedAt],
    ['COT-000007', legacy.savedAt, 2, '2026-04-01T00:00:00.000Z']);
  assert.equal(history.save(evaluate(form)).record.number, 'COT-000008', 'the legacy folio is respected');
  const invalid = memory(JSON.stringify([{ ...legacy, revision: 0 }]));
  assert.equal(createDemoHistory(invalid).error, 'El historial de prueba no se puede leer; no se modificaron sus datos.');
  assert.deepEqual(invalid.inspect().writes, 0);
});
