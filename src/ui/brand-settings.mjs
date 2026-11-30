import { validateBrand } from '../domain/brands.mjs';

/** Owner-scoped maintainer; only explicit form submit writes. */
export function createBrandSettings(onChange) {
  const section = document.querySelector('#brand-heading').closest('section');
  const select = section.querySelector('#brand-saved');
  const form = section.querySelector('#brand-form');
  const name = form.elements.namedItem('name');
  const color = form.elements.namedItem('color');
  const feedback = section.querySelector('#brand-feedback');
  const failure = section.querySelector('#brand-error');
  const edit = section.querySelector('#edit-brand');
  const fresh = section.querySelector('#new-brand');
  const archive = section.querySelector('#archive-brand');
  const quotable = section.querySelector('#brand-quotable');
  const quotableRow = section.querySelector('.brand-quotable');
  const quotableText = section.querySelector('#brand-quotable-text');
  const quotableNote = section.querySelector('#brand-quotable-note');
  let source = null;
  let brands = null;
  let editing = null;
  let pending = false;
  let admin = false;
  let writing = null;
  const snapshot = () => brands ? [...brands] : [];
  function controls(selected = '') {
    select.replaceChildren(new Option('Nueva marca', ''));
    for (const brand of brands ?? []) if (!brand.archivedAt) select.add(new Option(brand.name, brand.id));
    select.value = brands?.some(brand => brand.id === selected && !brand.archivedAt) ? selected : '';
    for (const control of [select, edit, fresh, archive, ...form.elements]) control.disabled = brands === null || pending;
    edit.disabled = archive.disabled = brands === null || pending || !select.value;
    failure.hidden = brands !== null || !failure.textContent;
    renderQuotable();
  }
  /** The brand the editor is currently pointed at, which is the one the switch decides about. */
  const editedBrand = () => (brands ?? []).find(item => item.id === select.value && !item.archivedAt) ?? null;
  /**
   * Availability for quoting is a property of the brand being edited, so it lives in the editor
   * beside its name and colour rather than in a list of its own. It is never read as «Quitar
   * marca»: that button archives the brand out of the maintenance lists, this decides whether its
   * spools are offered. Only an administrator may write it, so a member gets no control the server
   * would reject, and «Nueva marca» has nothing to decide about until it is saved.
   */
  function renderQuotable() {
    const brand = editedBrand();
    const show = admin && !!brand;
    quotableRow.hidden = !show;
    quotableNote.hidden = !show;
    if (!show) { quotable.checked = false; quotable.disabled = true; delete quotable.dataset.brandId; return; }
    // While a write is pending the switch shows the decision being written, not the stale state.
    const next = writing?.id === brand.id ? writing.next : brand.quotable !== false;
    quotable.checked = next;
    quotable.disabled = brands === null || pending;
    quotable.dataset.brandId = brand.id;
    quotable.dataset.quotable = String(next);
    quotable.setAttribute('aria-label', `Disponible para cotizar · ${brand.name}`);
    quotableText.textContent = next ? 'Disponible para cotizar' : 'No disponible para cotizar';
  }
  async function setQuotable(id, next) {
    const brand = brands?.find(item => item.id === id && !item.archivedAt);
    if (!admin || !source || pending || !brand || brand.quotable === next) { renderQuotable(); return; }
    const current = source;
    const selected = select.value;
    pending = true; writing = { id: brand.id, next }; clearError(); controls(selected);
    try {
      const result = await current.brands.setBrandQuotable(brand.id, next, brand.revision);
      if (source !== current) return;
      brands = brands.map(item => item.id === brand.id ? result.brand : item);
      feedback.textContent = next
        ? `Marca «${brand.name}» disponible para cotizar.`
        : `Marca «${brand.name}» no disponible para cotizar. Sigue en las listas de mantención y se conservan sus bobinas, compras y cálculos guardados.`;
      controls(selected); onChange(snapshot());
      try {
        const loaded = await current.brands.list();
        if (source !== current) return;
        brands = loaded; controls(selected); onChange(snapshot());
      } catch {
        if (source === current) feedback.textContent = 'Disponibilidad guardada. No se pudo actualizar la lista; recarga para reintentar.';
      }
    } catch (error) { if (source === current) report(error.message); }
    finally { if (source === current) { pending = false; writing = null; controls(selected); } }
  }
  quotable.addEventListener('change', () => {
    const id = quotable.dataset.brandId;
    if (id) void setQuotable(id, quotable.checked);
    else renderQuotable();
  });
  function resetForm() { form.reset(); color.value = '#565c59'; editing = null; }
  function report(message, field) {
    feedback.textContent = message;
    if (field) { field.setAttribute('aria-invalid', 'true'); field.setAttribute('aria-describedby', 'brand-feedback'); field.focus(); }
  }
  function clearError() {
    feedback.textContent = '';
    for (const field of form.querySelectorAll('[aria-invalid]')) { field.removeAttribute('aria-invalid'); field.removeAttribute('aria-describedby'); }
  }
  fresh.addEventListener('click', () => { clearError(); resetForm(); controls(); name.focus(); });
  select.addEventListener('change', () => {
    edit.disabled = archive.disabled = !select.value;
    renderQuotable();
  });
  archive.addEventListener('click', async () => {
    const brand = brands?.find(item => item.id === select.value && !item.archivedAt);
    if (!source || pending || !brand) return;
    if (!window.confirm(`¿Quitar la marca «${brand.name}» de las listas? Se conservarán las bobinas relacionadas, compras y cálculos guardados. No se puede restaurar desde esta página.`)) return;
    const current = source;
    pending = true; clearError(); controls(brand.id);
    try {
      const result = await current.brands.archiveBrand(brand.id, brand.revision);
      if (source !== current) return;
      brands = brands.map(item => item.id === brand.id ? result.brand : item);
      editing = null; resetForm();
      const fallback = brands.find(item => !item.archivedAt)?.id ?? '';
      feedback.textContent = 'Marca quitada de las listas. Se conserva el historial.';
      controls(fallback); onChange(snapshot());
      try {
        const loaded = await current.brands.list();
        if (source !== current) return;
        brands = loaded;
        onChange(snapshot());
      } catch {
        if (source === current) feedback.textContent = 'Marca quitada de las listas. No se pudo actualizar la lista; recarga para reintentar.';
      }
    } catch (error) { if (source === current) report(error.message); }
    finally { if (source === current) { pending = false; controls(brands?.find(item => !item.archivedAt)?.id ?? ''); } }
  });
  edit.addEventListener('click', () => {
    const brand = brands?.find(item => item.id === select.value);
    if (!brand) return;
    clearError(); editing = brand; name.value = brand.name; color.value = brand.color ?? '#565c59'; name.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!source || !brands || pending) return;
    clearError();
    let input;
    try { input = validateBrand({ name: name.value, color: color.value }); }
    catch (error) { report(error.message, name); return; }
    const current = source;
    const selected = select.value;
    pending = true; controls(selected);
    try {
      const result = editing
        ? await current.brands.updateBrand(editing.id, input, editing.revision)
        : await current.brands.createBrand(input);
      if (source !== current) return;
      editing = result.brand;
      brands = [...brands.filter(item => item.id !== result.brand.id), result.brand];
      name.value = result.brand.name; color.value = result.brand.color;
      feedback.textContent = 'Marca guardada en tu cuenta.';
      controls(result.brand.id); onChange(snapshot());
      try {
        const loaded = await current.brands.list();
        if (source !== current) return;
        if (!loaded.some(item => item.id === editing.id)) throw new Error('La lista no incluye la marca guardada.');
        brands = loaded; editing = loaded.find(item => item.id === editing.id);
        onChange(snapshot());
      } catch {
        if (source === current) feedback.textContent = 'Marca guardada en tu cuenta. No se pudo actualizar la lista; recarga para reintentar.';
      }
    } catch (error) { if (source === current) report(error.message); }
    finally { if (source === current) { pending = false; controls(editing?.id ?? selected); } }
  });
  function clear() {
    source = null; brands = null; editing = null; pending = false; admin = false; writing = null;
    resetForm(); select.replaceChildren(); clearError(); failure.textContent = 'Comprobando acceso remoto…'; controls();
    onChange([]);
  }
  async function load(repository, isCurrent, role) {
    const current = repository;
    source = current; admin = role === 'admin';
    try {
      const loaded = await current.brands.list();
      if (!isCurrent() || source !== current) return;
      brands = loaded; failure.textContent = ''; controls(loaded.find(item => !item.archivedAt)?.id); onChange(snapshot());
    } catch {
      if (!isCurrent() || source !== current) return;
      brands = null; failure.textContent = 'No se pudieron leer las marcas. Comprueba la conexión y recarga para reintentar.'; controls(); onChange([]);
    }
  }
  clear();
  return { clear, load, snapshot };
}
