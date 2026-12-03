import { normalizeClient } from '../domain/quote-client.mjs';

const KEY = 'calc3d.demo.quotes.v1';
// A deleted folio stays consumed, exactly as the server counter does. The history array keeps its
// shape, so the watermark lives in its own key; an absent or invalid one falls back to the highest
// number still stored, which can never hand out a folio a live record already uses.
const COUNTER_KEY = 'calc3d.demo.quotes.counter.v1';
const CONFLICT_ERROR = 'El historial cambió en otra pestaña; recarga la página antes de guardar.';
const REVISION_ERROR = 'La cotización cambió; recarga antes de guardar.';
const numberValue = (number) => {
  if (typeof number !== 'string' || !/^COT-0*[1-9]\d*$/.test(number)) return null;
  const value = Number(number.slice(4));
  return Number.isSafeInteger(value) && value > 0 && number === `COT-${String(value).padStart(6, '0')}` ? value : null;
};
const READ_ERROR = 'El historial de prueba no se puede leer; no se modificaron sus datos.';
// Records written before the update path existed carry neither field: never modified, revision 1.
const revisionOf = (item) => Number.isSafeInteger(item?.revision) && item.revision > 0 ? item.revision : 1;
const validStored = (item) => (!Object.hasOwn(item, 'revision') || (Number.isSafeInteger(item.revision) && item.revision > 0))
  && (!Object.hasOwn(item, 'updatedAt') || item.updatedAt === null
    || (typeof item.updatedAt === 'string' && !Number.isNaN(Date.parse(item.updatedAt))));
const validGift = (item) => item.input.purpose !== 'gift' || (item.form?.purpose === 'gift'
  && Number.isFinite(item.result.giftCost) && item.result.giftCost === item.result.totalCost
  && item.result.basePrice === 0 && item.result.finalPrice === 0 && item.result.commercialProfit === 0);

// Only this adapter writes demo records. A failed read never initializes over unknown data.
export function createDemoHistory(storage, { now = () => new Date(), id = () => crypto.randomUUID() } = {}) {
  let records;
  let loadedRaw;
  let error = null;
  try {
    loadedRaw = storage.getItem(KEY);
    const decoded = loadedRaw === null ? [] : JSON.parse(loadedRaw);
    if (!Array.isArray(decoded) || !decoded.every((item) => item && validStored(item) && typeof item.id === 'string' && typeof item.savedAt === 'string' && typeof item.title === 'string' && !Number.isNaN(Date.parse(item.savedAt)) && typeof item.spoolId === 'string' && item.form && typeof item.form === 'object' && item.input && ['sale', 'internal', 'gift'].includes(item.input.purpose) && item.result && Number.isFinite(item.result.totalCost) && Number.isFinite(item.result.finalPrice) && validGift(item))) throw Error('invalid');
    const numbered = decoded.filter((item) => Object.hasOwn(item, 'number'));
    if (numbered.some((item) => numberValue(item.number) === null)
      || new Set(numbered.map((item) => item.number)).size !== numbered.length
      || decoded.some((item) => {
        if (!Object.hasOwn(item, 'client')) return false;
        const { client, error: clientError } = normalizeClient(item.client);
        return clientError || ['name', 'phone', 'email'].some((field) => item.client[field] !== client[field]);
      })) throw Error('invalid');
    records = decoded;
  } catch {
    error = READ_ERROR;
    records = [];
  }
  const copy = (item) => structuredClone(item);
  const present = (item) => copy({ ...item, updatedAt: item.updatedAt ?? null, revision: revisionOf(item) });
  let consumed = 0;
  try {
    const stored = Number(storage.getItem(COUNTER_KEY));
    if (Number.isSafeInteger(stored) && stored > 0) consumed = stored;
  } catch { consumed = 0; }
  const watermark = () => records.reduce((max, item) => Math.max(max, numberValue(item.number) || 0), consumed);
  // The watermark is persisted before the history shrinks: a write that fails afterwards leaves the
  // folio consumed, which only skips a number, while the reverse could reuse a delivered folio.
  const consume = (value) => { consumed = Math.max(consumed, value); try { storage.setItem(COUNTER_KEY, String(consumed)); } catch { /* the history itself is authoritative */ } };
  return {
    get error() { return error; },
    list() { return records.map(present); },
    get(recordId) { const record = records.find((item) => item.id === recordId); return record ? present(record) : null; },
    save(evaluated, clientFields = {}) {
      if (!evaluated?.result || evaluated.error || !evaluated.title || !evaluated.spoolId || !evaluated.input || !validGift(evaluated)) return { ok: false, error: 'No se puede guardar un cálculo inválido.' };
      if (error) return { ok: false, error };
      const { client, error: clientError } = normalizeClient(clientFields);
      if (clientError) return { ok: false, error: clientError };
      try {
        if (storage.getItem(KEY) !== loadedRaw) return { ok: false, error: CONFLICT_ERROR };
        const highest = watermark();
        if (highest >= Number.MAX_SAFE_INTEGER) return { ok: false, error: 'No se puede asignar otro número de cotización en este navegador.' };
        const record = copy({ id: id(), savedAt: now().toISOString(), updatedAt: null, revision: 1, number: `COT-${String(highest + 1).padStart(6, '0')}`, client, title: evaluated.title, spoolId: evaluated.spoolId, form: evaluated.form, input: evaluated.input, result: evaluated.result });
        if (records.some((item) => item.id === record.id)) return { ok: false, error: 'No se pudo generar un identificador único; intenta de nuevo.' };
        const next = [record, ...records];
        const raw = JSON.stringify(next);
        storage.setItem(KEY, raw);
        loadedRaw = raw;
        records = next;
        // No watermark write here: the stored record itself carries the number it consumed.
        return { ok: true, record: present(record) };
      } catch {
        return { ok: false, error: 'No se pudo guardar en este navegador; el cálculo no quedó registrado.' };
      }
    },
    // Overwrites the snapshot in place: the folio, the identifier and the issue date are kept, the
    // modification date is recorded, and a stale revision loses instead of overwriting silently.
    update(recordId, expectedRevision, evaluated, clientFields = {}) {
      if (!evaluated?.result || evaluated.error || !evaluated.title || !evaluated.spoolId || !evaluated.input || !validGift(evaluated)) return { ok: false, error: 'No se puede guardar un cálculo inválido.' };
      if (error) return { ok: false, error };
      const { client, error: clientError } = normalizeClient(clientFields);
      if (clientError) return { ok: false, error: clientError };
      const index = records.findIndex((item) => item.id === recordId);
      if (index === -1 || revisionOf(records[index]) !== expectedRevision) return { ok: false, error: REVISION_ERROR };
      try {
        if (storage.getItem(KEY) !== loadedRaw) return { ok: false, error: CONFLICT_ERROR };
        const current = records[index];
        const record = copy({ ...current, number: current.number, savedAt: current.savedAt,
          updatedAt: now().toISOString(), revision: revisionOf(current) + 1, client,
          title: evaluated.title, spoolId: evaluated.spoolId, form: evaluated.form,
          input: evaluated.input, result: evaluated.result });
        const next = records.map((item, position) => position === index ? record : item);
        const raw = JSON.stringify(next);
        storage.setItem(KEY, raw);
        loadedRaw = raw;
        records = next;
        return { ok: true, record: present(record) };
      } catch {
        return { ok: false, error: 'No se pudo guardar en este navegador; el cálculo no quedó registrado.' };
      }
    },
    // Real deletion, with the folio left consumed so no later quotation can reuse the number.
    remove(recordId, expectedRevision) {
      if (error) return { ok: false, error };
      const index = records.findIndex((item) => item.id === recordId);
      if (index === -1 || revisionOf(records[index]) !== expectedRevision) return { ok: false, error: REVISION_ERROR };
      try {
        if (storage.getItem(KEY) !== loadedRaw) return { ok: false, error: CONFLICT_ERROR };
        const record = records[index];
        consume(watermark());
        const next = records.filter((item, position) => position !== index);
        const raw = JSON.stringify(next);
        storage.setItem(KEY, raw);
        loadedRaw = raw;
        records = next;
        return { ok: true, record: present(record) };
      } catch {
        return { ok: false, error: 'No se pudo borrar en este navegador; la cotización sigue registrada.' };
      }
    },
  };
}
