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
| T1 | S2, S3 | Search and facet-count domain, node tests first | |
| T2 | S1, S4, S6, S9 | Dialog component and styles from the chosen artboard | |
| T3 | S1, S5, S7 | Wire the calculator and the extra filament rows | |
| T4 | S8 | Repair the e2e assertions the control change strands | |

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

L6. Pending, not part of this feature: the owner reports the per-brand identifier colours are too dark, which he
had raised before without getting an answer or a suggested palette. Brand colours live in `calc3d_brands.color`
per brand, not as a fixed palette in the source; the only literal in `src/ui/brand-settings.mjs:114,153` is
`#565c59`, a border grey. Tracked as the next task after this feature.
