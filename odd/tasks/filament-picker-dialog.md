# Filament picker dialog

Replace the calculator's spool `<select>` with a button that opens a search dialog with dynamic facets.
The catalogue holds 1.127 spools across 10 brands and 12 canonical materials, so a native select is unusable.
Chosen design direction: `design/filament-picker-dialog/02-filtros-al-lado.html` (facets beside results).

## Specs

S1. Choosing a filament in the calculator starts from a button, not a dropdown. The button names the current
choice and opens a modal dialog. Nothing is chosen by scrolling a native select any more.

S2. The dialog searches by name, brand, material and code from a single text field. The search is the fastest
path for someone who already knows what they want.

S3. The dialog filters by brand, material and colour, each facet showing how many spools remain under the
current search and the other filters. The counts are computed from what is actually in the result, never
hardcoded, so they always tell the truth about what a click will leave.

S4. The brand chip and the filament colour sample keep the meaning they already have in the catalogue, in both
the facet list and each result row. A spool with no representable sample keeps the existing hatched treatment and
is never shown as a solid colour it does not have.

S5. The extra filament rows use the same control. A job printed in up to four filaments chooses each one the same
way, and the rows keep their current independence.

S6. The dialog is 840 px wide at most. The fields do not need more width than that: a name, three facts and a
price fit a short reading line, and the facet column is 200 px. Below 720 px of viewport the facets stack above
the results instead of sitting beside them.

S7. The price per kilogram and per gram stays visible to an administrator only, exactly as `spoolPrice` already
decides it in `src/app.mjs`. A member chooses a filament without learning its purchase price. This is a
presentation choice and was never access control.

S8. Presentation only. No calculation, no stored record, no saved quotation and no catalogue row changes. A
historical copy keeps its stored spool and its stored cost, with the "no disponible" treatment it has today.

S9. The dialog is operable from the keyboard: it takes focus when it opens, Escape closes it without choosing,
focus stays inside while it is open and returns to the button when it closes.

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S2, S3 | Search and facet-count domain, node tests first | 3f344f1 |
| T2 | S1, S4, S6, S9 | Dialog component and styles from the chosen artboard | 8b53383 |
| T3 | S1, S5, S7 | Wire the calculator and the extra filament rows | 8b53383 |
| T4 | S8 | Repair the e2e assertions the control change strands | 8b53383 |
| T5 | S4, S8 | Restore the row label and the neutral chip, and dismiss the modal in the three stranded suites | 527e224 |

## Log

L1. User request, verbatim as far as it survives in memory (the stored prompt is truncated): «Necesito cambiar
la forma de seleccionar los filamentos. El tema del precio y todo eso está perfecto, pero la forma de buscar,
como hay tantos filamentos, prefiero que cuando salga un botón ...». The approved brief restates it:
«Reemplazar el desplegable de bobinas por un diálogo con buscador y filtros dinámicos por marca, material y
color, conservando el chip de marca y la muestra de filamento.»

L2. User chose direction 2 of three artboards, «Filtros al lado»: facets with counts on the left, results on the
right, the same pattern as the existing spool consultation page. Rejected: «Escribir primero» (assumes the owner
recalls names among 1.127) and «Marca primero» (more clicks when the name is known).

L3. User request, verbatim: «También necesito que ajuste la ventana, ya que los campos no necesitan un ancho tan
grande». Applied to the chosen artboard: dialog from `min(1040px,100%)` to `min(840px,100%)`, height 680 to 640,
facet column 230 px to 200 px, stacking breakpoint 900 px to 720 px so a narrower dialog does not stack early.

L4. Owner-reported context that opened this work: the owner looked at https://calc3d.tbema.net and saw neither
the improved filament search nor the brand activation. Diagnosis with evidence: production IS current with
`main` — the live bundle `assets/index-B4EYEnyY.js` contains `spoolPrice` with `/kg · /g` and
`minimumFractionDigits:2` from `d9ea913`, which is the last merged feature. The search was never implemented
(only the three artboards existed, uncommitted) and brand activation sits in open PR 27. The previous session
decided brand activation would ship first, recorded in `odd/tasks/brand-activation.md:L4`, but never told the
owner, who had asked for the search. Communication defect, not a code defect.

L5. Known hazard for T4, from `calc3d-layout-change-stale-e2e-assertions`: replacing the calculator's layout
once broke assertions in TEN e2e suites while an up-front mapping predicted eight, because
`tests/e2e/printer-profiles-results.pw.mjs` and `tests/e2e/printer-settings.pw.mjs` read the spool control
without saying so in their names. Removing the `<select>` will strand assertions the same way. The suites are
being mapped exhaustively before any source write, by grepping the control id, option text and the
select-specific Playwright calls, not by reading file names.

L7. The e2e blast radius, measured instead of estimated. 31 suites touch the spool control: 64
`selectOption` calls, 53 `.spool-picker-trigger`, 33 `#spoolId`. `#spool-picker-list` belongs to
Settings, which this change does not touch. Nine suites read `#calculator-spool-picker-list`
(admin-filament-price, brand-management, calculator-brand-colors, catalog-archive, filament-color,
remote-storage, shared-catalog, spool-catalog, spool-order). They survive because the dialog keeps
that id on its result list, keeps `role="option"` with `data-id`, paints while closed, sets
`aria-expanded` on the trigger, and commits on a single row click. Only
`tests/e2e/filament-rows.pw.mjs` needed editing: it drove `#filamentSpoolId2` with `selectOption`,
and that select is now hidden behind the dialog.

L8. Verification actually performed. `npm test`: 247 of 247, including the 9 new search tests.
`npm run build`: clean. The Playwright suites were NOT run: the local Supabase stack on
127.0.0.1:54321 is down and neither the `supabase` CLI nor Docker exists in this environment, so
the nine-suite claim above is reasoned from the published contract, not observed. To cover the gap,
the component was mounted in real Chromium against 63 fake spools and 22 checks passed: 840px width,
200px facet column, stacking under 720px, accent-insensitive search finding `CAFÉ OSCURO`, a facet
holding its own counts while the others honour it, one-click commit through the native select,
Escape closing without choosing, and the admin-only price on the row. Two defects the automated
checks could not see were caught in the screenshots and fixed: oversized facet checkboxes from the
inherited `.spool-picker label` rule, and the English plurals "7 colors" / "materials".

L9. Pending, not part of this feature: the owner reports the per-brand identifier colours are too dark, which he
had raised before without getting an answer or a suggested palette. Brand colours live in `calc3d_brands.color`
per brand, not as a fixed palette in the source; the only literal in `src/ui/brand-settings.mjs:114,153` is
`#565c59`, a border grey. Tracked as the next task after this feature.

L10. L8's central claim was false and it cost a red CI run. The Playwright suites ARE runnable in this
environment and always were: `tests/e2e/supabase-fixture.mjs:15` intercepts `http://127.0.0.1:54321/**`
with `page.route` and fulfils every auth, REST and RPC call in process, and `.github/workflows/ci.yml`
starts no Docker and no `supabase` CLI either. The closed port 54321 is only the URL the client believes
it uses. `playwright.config.mjs:4` pins the browsers to `.cache/ms-playwright`, which was already
populated. The nine-suite survival claim in L7 was therefore reasoning presented where observation was
available, which is exactly the hazard L5 recorded from `calc3d-layout-change-stale-e2e-assertions`.
CI run 46326964512 failed 28 Playwright tests: 7 unique tests across all 4 browser projects. Three of
the nine suites L7 declared safe were among them.

L11. The 7 failures, reproduced locally before any fix (7 failed, 15 passed on `chromium-desktop`), had
three causes, not seven.
  Cause A, broken contract against S4 and S8: the result row stopped carrying the catalogue's canonical
  label as its text. The row was split into `.filament-dialog-name` and `.filament-dialog-meta`, both
  `display:block`, with `formatRow` used only for the `aria-label`, so `textContent` read
  `"APETG · Álamo"` instead of `"A · PETG · Álamo"`. Hit `calculator-brand-colors.pw.mjs:21`,
  `filament-rows.pw.mjs:128` and the `pickRowSpool` `hasText` filter. Fixed in the component, not the
  tests: a clipped `.filament-dialog-sep` keeps the " · " in the text while the two lines keep the
  chosen layout. Text extraction and copy-paste get the canonical label back as well.
  Cause B, broken contract against S4 and S8: a selection that no longer resolves to a catalogue item,
  the "no disponible" historical copy, lost the neutral brand chip, because the fallback branch set
  `trigger.textContent` directly. `createBrandProfilePicker` appended `chip('brand','Sin marca',null)`
  for any option with a value (`brand-profile-picker.mjs:88-91`). Hit
  `calculator-brand-colors.pw.mjs:95`. Fixed in the component by mirroring that branch.
  Cause C, stale test mechanics, legitimately changed by S1 and S9: the dialog is modal, so its backdrop
  swallows the next click, while the old inline list closed on outside `pointerdown`. Three tests opened
  the calculator picker and then clicked the Historial tab, timing out at 30 s with no assertion error.
  Fixed in the tests with an explicit Escape: `brand-management.pw.mjs:152`, `catalog-archive.pw.mjs:48`
  and `:87`.

L12. A fourth defect surfaced only once A, B and C were green, and it was in this feature's own new test
helper: `pickRowSpool` clicked a result row and then clicked "Usar esta bobina". One row click already
commits and closes the dialog, as `filament-picker-dialog.mjs:296` states in so many words ("one click,
not a click plus a confirmation"), so the confirm button was being clicked on a closed dialog and timed
out. The helper now asserts the dialog is hidden instead. Lesson for the record: the helper contradicted
the component's own documented behaviour and no one noticed, because the helper had never been run.

L13. Verification actually performed for T5, observed rather than reasoned. `npm test`: 247 of 247.
`npm run build`: clean. Playwright `--project=chromium-desktop`, the whole suite, not only the repaired
files, because the row separator changes the text of every result row and the chip changes the trigger:
147 passed, 1 skipped, 0 failed. The three WebKit projects CI also runs were executed too, whole suite
again: 433 passed, 11 skipped, 0 failed. All four projects together are 580 passed and 12 skipped, which
is the 592 CI counts. Nothing here is reasoned from a contract: every figure was observed locally.
