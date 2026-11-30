import { createFilamentSample } from './filament-color.mjs';
import { searchFilaments } from '../domain/filament-search.mjs';

/**
 * A catalogue of 1.127 spools is unusable as a dropdown, so the choice moves into a dialog with a
 * search field and facets whose counts say what a click would leave.
 *
 * The native select still owns the selection identity, exactly as the previous list did: this
 * module only presents it and writes back through `select.value` plus a `change` event. Nothing
 * here computes a cost or touches a stored record.
 */
const FACET_LABELS = { brand: 'Marca', material: 'Material', color: 'Color' };
/** Spanish plurals are not an appended 's', and each noun carries its own article. */
const FACET_PLURALS = {
  brand: { article: 'las', noun: 'marcas' },
  material: { article: 'los', noun: 'materiales' },
  color: { article: 'los', noun: 'colores' },
};
const FACET_QUERY = { brand: 'brands', material: 'materials', color: 'colors' };
const SHOWN = 5;

export function createFilamentPickerDialog(select, {
  root = select.closest('.spool-picker'),
  /* The result list keeps the id and the `role="option"` / `data-id` contract the previous inline
     list published, because it is the catalogue's observable surface and tests read it. */
  listId = null,
  label = 'Bobina',
  title = 'Elegir filamento',
  hint = 'Filtrá por marca, material o color. Los contadores muestran lo que queda disponible.',
  formatRow = item => `${item.material} · ${item.brand?.trim() || 'Sin marca'} · ${item.name}${item.filamentColor ? ` · ${item.filamentColor}` : ''}`,
  describe = () => '',
} = {}) {
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'spool-picker-trigger filament-picker-trigger';
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-haspopup', 'dialog');

  const dialog = document.createElement('dialog');
  dialog.className = 'filament-dialog';
  dialog.setAttribute('aria-label', title);
  dialog.innerHTML = `
    <form class="filament-dialog-form" method="dialog">
      <button class="filament-dialog-close" type="button" aria-label="Cerrar">&times;</button>
      <div class="filament-dialog-head">
        <h2></h2>
        <p></p>
      </div>
      <div class="filament-dialog-search">
        <input type="search" class="filament-dialog-query" autocomplete="off"
               placeholder="Buscar por nombre, marca, material o código…" aria-label="Buscar filamento">
      </div>
      <div class="filament-dialog-body">
        <div class="filament-dialog-facets" aria-label="Filtros"></div>
        <div class="filament-dialog-results-wrap">
          <div class="filament-dialog-bar">
            <span class="filament-dialog-count" aria-live="polite"></span>
            <span class="filament-dialog-pills"></span>
          </div>
          <div class="filament-dialog-results spool-picker-list" role="listbox" aria-label="Filamentos" tabindex="-1"></div>
        </div>
      </div>
      <div class="filament-dialog-foot">
        <span class="filament-dialog-chosen"></span>
        <span class="filament-dialog-actions">
          <button class="secondary-action filament-dialog-cancel" type="button">Cancelar</button>
          <button class="primary filament-dialog-confirm" type="button">Usar esta bobina</button>
        </span>
      </div>
    </form>`;
  root.append(trigger, dialog);
  root.classList.add('spool-picker-enhanced', 'filament-picker-enhanced');

  const node = selector => dialog.querySelector(selector);
  const query = node('.filament-dialog-query');
  const facetsBox = node('.filament-dialog-facets');
  const resultsBox = node('.filament-dialog-results');
  const countBox = node('.filament-dialog-count');
  const pillsBox = node('.filament-dialog-pills');
  const chosenBox = node('.filament-dialog-chosen');
  const confirm = node('.filament-dialog-confirm');
  if (listId) resultsBox.id = listId;
  node('.filament-dialog-head h2').textContent = title;
  node('.filament-dialog-head p').textContent = hint;

  let items = [];
  /** Filters live only while the dialog is open; the committed choice lives in the select. */
  let state = { text: '', brands: [], materials: [], colors: [] };
  let draft = null;
  let expanded = new Set();

  const chip = (kind, name, color) => {
    const span = document.createElement('span');
    span.className = `${kind}-chip`;
    span.title = `${kind === 'brand' ? 'Marca' : 'Filamento'}: ${name}`;
    span.setAttribute('aria-hidden', 'true');
    if (color) span.style.backgroundColor = color;
    else span.classList.add(`${kind}-chip-neutral`);
    return span;
  };

  function renderFacet(name, options) {
    const group = document.createElement('div');
    group.className = 'filament-dialog-facet';
    group.setAttribute('role', 'group');
    const heading = document.createElement('h3');
    heading.textContent = FACET_LABELS[name];
    group.append(heading);
    const open = expanded.has(name);
    const shown = open ? options : options.slice(0, SHOWN);
    for (const option of shown) {
      const row = document.createElement('label');
      row.className = 'filament-dialog-option';
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = option.selected;
      box.value = option.value;
      box.dataset.facet = name;
      row.append(box);
      if (name === 'color') {
        row.append(option.sample?.hex
          ? chip('filament', option.label, option.sample.hex)
          : chip('filament', option.label, null));
      }
      const text = document.createElement('span');
      text.className = 'filament-dialog-option-label';
      text.textContent = option.label;
      const count = document.createElement('span');
      count.className = 'filament-dialog-n';
      count.textContent = new Intl.NumberFormat('es-CL').format(option.count);
      row.append(text, count);
      group.append(row);
    }
    if (options.length > SHOWN) {
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'filament-dialog-more';
      more.dataset.facet = name;
      const { article, noun } = FACET_PLURALS[name];
      more.textContent = open ? `Ver menos ${noun}` : `Ver ${article} ${options.length} ${noun}`;
      group.append(more);
    }
    facetsBox.append(group);
  }

  function renderResults(results) {
    resultsBox.replaceChildren();
    if (!results.length) {
      const empty = document.createElement('p');
      empty.className = 'filament-dialog-empty';
      empty.textContent = 'Ningún filamento coincide. Quitá un filtro o cambiá la búsqueda.';
      resultsBox.append(empty);
      return;
    }
    for (const item of results) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'filament-dialog-row spool-picker-option';
      row.setAttribute('role', 'option');
      row.dataset.id = item.id;
      const chosen = (draft ?? select.value) === item.id;
      row.setAttribute('aria-selected', chosen ? 'true' : 'false');
      const samples = document.createElement('span');
      samples.className = 'filament-dialog-samples';
      samples.append(chip('brand', item.brand || 'Sin marca', item.brandColor));
      if (item.filamentColor || item.filamentColorHex) {
        samples.append(createFilamentSample(item, { compact: true }));
      }
      const text = document.createElement('span');
      text.className = 'filament-dialog-text';
      const name = document.createElement('span');
      name.className = 'filament-dialog-name';
      name.textContent = item.name || item.label;
      const meta = document.createElement('span');
      meta.className = 'filament-dialog-meta';
      /* «muestra aproximada» is not repeated here: the sample beside the row already says
         «Aprox.», and on a single line the repetition pushed the name out of view. */
      meta.textContent = [item.material, item.brand?.trim() || 'Sin marca', item.filamentColor || null]
        .filter(Boolean).join(' · ');
      /* The row is laid out as two lines, but its text content stays the catalogue's canonical
         label, the one `formatRow` builds by joining with " · ". Copy-paste, text extraction and
         the e2e assertions all read the row's text, so the separator has to be in the DOM; it is
         only hidden from sight, because the layout already separates the two lines visually. */
      const separator = document.createElement('span');
      separator.className = 'filament-dialog-sep';
      separator.setAttribute('aria-hidden', 'true');
      separator.textContent = ' · ';
      text.append(name, separator, meta);
      row.append(samples, text);
      const extra = describe(item);
      if (extra) {
        const price = document.createElement('span');
        price.className = 'filament-dialog-price';
        price.textContent = extra;
        row.append(price);
      }
      row.setAttribute('aria-label', `${formatRow(item)}; Marca: ${item.brand || 'Sin marca'}; Filamento: ${item.filamentColor || 'sin color indicado'}`);
      resultsBox.append(row);
    }
  }

  function renderPills() {
    pillsBox.replaceChildren();
    for (const [facet, key] of Object.entries(FACET_QUERY)) {
      for (const value of state[key]) {
        const pill = document.createElement('span');
        pill.className = 'filament-dialog-pill';
        pill.append(document.createTextNode(value));
        const drop = document.createElement('button');
        drop.type = 'button';
        drop.dataset.facet = facet;
        drop.dataset.value = value;
        drop.className = 'filament-dialog-pill-drop';
        drop.setAttribute('aria-label', `Quitar filtro ${value}`);
        drop.textContent = '×';
        pill.append(drop);
        pillsBox.append(pill);
      }
    }
  }

  function paint() {
    const { results, total, facets } = searchFilaments(items, state);
    facetsBox.replaceChildren();
    for (const name of Object.keys(FACET_LABELS)) renderFacet(name, facets[name]);
    renderResults(results);
    renderPills();
    const number = new Intl.NumberFormat('es-CL');
    countBox.textContent = `${number.format(results.length)} de ${number.format(total)}`;
    const chosen = items.find(item => item.id === (draft ?? select.value));
    chosenBox.textContent = chosen ? `Elegida: ${formatRow(chosen)}` : 'Ninguna elegida todavía';
    confirm.disabled = !chosen;
  }

  function open() {
    if (trigger.disabled) return;
    trigger.setAttribute('aria-expanded', 'true');
    draft = select.value || null;
    state = { text: '', brands: [], materials: [], colors: [] };
    expanded = new Set();
    query.value = '';
    paint();
    dialog.showModal();
    query.focus();
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  function commit() {
    if (!draft) return;
    select.value = draft;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    close();
  }

  dialog.addEventListener('close', () => {
    draft = null;
    trigger.setAttribute('aria-expanded', 'false');
    trigger.focus();
  });
  trigger.addEventListener('click', open);
  node('.filament-dialog-close').addEventListener('click', close);
  node('.filament-dialog-cancel').addEventListener('click', close);
  confirm.addEventListener('click', commit);

  query.addEventListener('input', () => { state = { ...state, text: query.value }; paint(); });

  facetsBox.addEventListener('change', event => {
    const box = event.target.closest('input[type="checkbox"]');
    if (!box) return;
    const key = FACET_QUERY[box.dataset.facet];
    const next = new Set(state[key]);
    if (box.checked) next.add(box.value); else next.delete(box.value);
    state = { ...state, [key]: [...next] };
    paint();
  });

  facetsBox.addEventListener('click', event => {
    const more = event.target.closest('.filament-dialog-more');
    if (!more) return;
    const name = more.dataset.facet;
    if (expanded.has(name)) expanded.delete(name); else expanded.add(name);
    paint();
  });

  pillsBox.addEventListener('click', event => {
    const drop = event.target.closest('.filament-dialog-pill-drop');
    if (!drop) return;
    const key = FACET_QUERY[drop.dataset.facet];
    state = { ...state, [key]: state[key].filter(value => value !== drop.dataset.value) };
    paint();
  });

  /* Clicking a result chooses it: one click, not a click plus a confirmation. The confirm button
     stays for the keyboard path, where arrows move focus and the choice is committed explicitly. */
  resultsBox.addEventListener('click', event => {
    const row = event.target.closest('.filament-dialog-row');
    if (!row) return;
    draft = row.dataset.id;
    commit();
  });

  /** Enter on a result confirms it, which is what a keyboard user expects from a listbox. */
  resultsBox.addEventListener('keydown', event => {
    const rows = [...resultsBox.querySelectorAll('.filament-dialog-row')];
    const index = rows.indexOf(document.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? rows.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows[next]?.focus();
    } else if (event.key === 'Enter' && index >= 0) {
      event.preventDefault();
      draft = rows[index].dataset.id;
      commit();
    }
  });

  query.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    resultsBox.querySelector('.filament-dialog-row')?.focus();
  });

  function renderSelection() {
    trigger.replaceChildren();
    const selected = items.find(item => item.id === select.value);
    if (selected) {
      trigger.append(chip('brand', selected.brand || 'Sin marca', selected.brandColor));
      const text = document.createElement('span');
      text.className = 'spool-picker-label';
      text.textContent = formatRow(selected);
      text.title = formatRow(selected);
      trigger.append(text);
      if (selected.filamentColorHex) trigger.append(chip('filament', selected.filamentColor, selected.filamentColorHex));
      trigger.setAttribute('aria-label', `${label}: ${formatRow(selected)}`);
      return;
    }
    /* A selection that no longer resolves to a catalogue item — a historical copy whose spool is
       gone — keeps the neutral brand chip the catalogue already gives it, so "no disponible" looks
       the same here as everywhere else. Only a genuinely empty option goes without a chip. */
    const option = select.selectedOptions[0] ?? select.options[0];
    if (option?.value) trigger.append(chip('brand', 'Sin marca', null), document.createTextNode(option.textContent));
    else trigger.textContent = option?.textContent || 'Elegir filamento…';
    trigger.setAttribute('aria-label', `${label}: ${trigger.textContent}`);
  }

  select.addEventListener('change', renderSelection);

  function render(next, disabled) {
    close();
    items = [...next];
    trigger.disabled = disabled || !items.length;
    trigger.setAttribute('aria-expanded', 'false');
    renderSelection();
    /* Paint while closed too: the catalogue the dialog offers is observable without opening it,
       which keeps the list honest and matches what the inline list published before. */
    state = { text: '', brands: [], materials: [], colors: [] };
    expanded = new Set();
    paint();
  }

  return { render, close, sync: renderSelection, open };
}
