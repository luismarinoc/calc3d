# Calculator workbench

Redesign the calculator page following `design/calculator-redesign/03-mesa-de-trabajo.html`, the chosen artboard.
The artboard is the visual spec; `design/system.md` is the token source. Scope covers both the layout and the
cost inputs the artboard introduces (labour breakdown, shipping and packaging, multi-filament).

## Specs

S1. The calculator page uses the workbench layout of `design/calculator-redesign/03-mesa-de-trabajo.html`:
numbered sections stacked vertically, each with a sticky left label column holding the section number, title,
and its running subtotal; plain dividers between dense rows; no nested cards; a sticky right summary panel.
It replaces the current three-column `display: contents` desktop grid in `src/styles.css`.

S2. Labour is an explicit, itemised cost. The user sets an hourly rate in CLP and a time unit, then minutes for
`Post-procesado`, `Empaque` and `Atención al cliente`. The section subtotal shows the money and the total minutes.
With a rate of 0 the labour cost is 0.

Labour must NOT reuse the existing `labor` and `maintenance` breakdown keys. Those are deliberately retired:
`tests/e2e/obsolete-summary-costs.pw.mjs` forbids the rows `Trabajo` and `Mantención` and renders their sum as a
single `Costos históricos` row that only appears when a historical copy is opened. Reusing them would change what
an already-saved record means. The new labour cost is therefore its own breakdown key, and `labor`/`maintenance`
keep their historical meaning and their existing presentation untouched.

S3. Shipping and packaging is a section with `Caja y empaque · CLP`, `Costo de envío · CLP`, and
`¿Quién paga el envío?` offering exactly TWO options: `Solo referencia` and `Lo paga el cliente`.

Packaging is always the seller's cost and is part of the cost the multiplier applies to. Shipping never enters
the cost and never carries the sale multiplier. With `Solo referencia` it does not affect any total and the
summary shows it in a distinct reference row. With `Lo paga el cliente` it is added to the final price after the
multiplier, so the seller's profit is unchanged and the shipping amount is passed through exactly.

The artboard's third option, `Lo absorbo yo`, is deliberately NOT implemented: see Log L14.

S4. A job may consume more than one filament. Material is a list of rows, each row a spool plus its grams, with
`+ Agregar filamento` to add one and a per-row remove control. The material subtotal is the sum of the rows, and
the section caption states the total grams and the number of colours.

S5. The summary panel lists each cost with its own proportion bar and its share of the total as a percentage,
sorted by weight. The `Mano de obra` row is hidden when it is zero, unlike `Otros costos`, which keeps its
current always-visible behaviour. Reference-only amounts are shown as such and excluded from the total. It keeps the existing
`Costo total`, sale price and `Ganancia estimada` values and the existing CLP `es-CL` formatting without decimals.

S6. The quotation can be downloaded as a PDF.

S7. Saved quotations keep working. Opening a historical copy must not break, must not silently gain costs it was
never saved with, and must not attribute new fields to a record that lacks them.

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S1 | Layout: `index.html`, `src/styles.css`, affected e2e layout tests | 970ae8b |
| T2 | S2 | Labour breakdown: form, `src/ui/quote.mjs`, `src/app.mjs`, SQL migration | 970ae8b |
| T3 | S3 | Shipping and packaging: domain, SQL migration, UI, e2e | 57f7e14 |
| T4 | S4, S7 | Multi-filament: domain, SQL migration, UI, e2e | pending |
| T5 | S5 | Summary proportions | d848933 |
| T6 | S6 | PDF export via the browser's print-to-PDF, PRODUCT.md | d988fc2 |

## Slice boundaries

T1 and T2 landed in one commit (`970ae8b`) instead of two. The labour section was written into `index.html` and
`src/app.mjs` before the layout commit closed, so the two became inseparable without cutting the diff by hand.
The commit also carries `design/calculator-redesign/` (three artboards, about 1,400 lines of self-contained
HTML), which pushes the reported slice well past the ~400-line guide. Reviewable code in it is roughly 400 lines;
the rest is design reference and tests. Remaining tasks land one commit each, closing before the next starts.

## Log

L1. User request, verbatim: «Quiero cambiar el diseño de mi página web. Mira este diseño y también quiero que veas
esto. Es una calculadora de referencia, pero también toma en cuenta cosas que nosotros no tomamos en cuenta. Claro,
nosotros seguimos con peso chileno. Esto está hecho en México. Pero pudieras ver qué podemos tomar que sea bueno
para nosotros. https://aprende3d.com/calculadora#calculadora»

L2. Scope chosen by the user from the reference calculator: labour (post-processing, packaging, customer support),
shipping and packaging with who pays it, PDF export, cost-distribution chart, and multi-filament. The user
explicitly did NOT select VAT or piece count, so neither is in scope. Currency stays CLP.

L3. Design `design/calculator-redesign/` holds three directions; `03-mesa-de-trabajo.html` is the chosen artboard
and `01-costo-a-la-vista.html` and `02-flujo-por-pasos.html` remain alternatives. The reference site's green palette
and multicolour doughnut were deliberately not adopted: the artboards use only `design/system.md` tokens, and the
cost distribution uses proportion plus label plus percentage instead of colour alone.

L17. Multi-filament shape, decided by the user against the recommendation and made safe. The list carries every
filament including the first, which therefore repeats `spool` and `grams`. Because it repeats, the two are never
allowed to disagree: a first entry contradicting `spool`/`grams` is rejected, independently in JavaScript and in
PostgreSQL, so the duplication is one truth plus a check rather than two possible truths. The ceiling of four is
enforced by the server, not by the form. An absent list keeps the single-spool path byte-identical.

The SQL RED is worth recording: before the migration, all fourteen new invalid shapes (a negative filament price,
a zero net weight, a list of five, a contradicting first entry) were ACCEPTED by the server, not rejected with a
different message. The validation was not ceremony.

L16. T1 left stale layout assertions in TWO more suites than the explorer mapped, found only when the FULL e2e
suite was run at T6 instead of just the suites believed affected. Their names hid them: `printer-profiles-results`
and `printer-settings` both drive the calculator despite reading as settings coverage. Both pinned the retired
three-column grid (rows shared across columns, a section head stacked above its first control) and the 800px page
budget. Rewritten to the L5 requirement with the same strictness. Lesson recorded: after a layout change, run the
whole browser suite before closing the unit, not only the files a search associates with it.

L15. T1 left a stale assertion behind. `tests/e2e/printer-profiles-results.pw.mjs` still budgeted
`scrollHeight <= 800` and had been failing since T1; it was not in the eight suites the explorer mapped, so the
layout change never reached it. Updated to the L5 requirement with the same strictness: no horizontal overflow,
every named control reachable and at least 44px, and the summary panel wholly inside the viewport with the page
scrolled both to the top and to the bottom.

L14. User decisions after reviewing T2, with one correction. Shipping: `Lo absorbo yo` was dropped from the
selector. The user first chose an interpretation under which an absorbed shipping cost is added to what the
client pays, which makes it numerically identical to `Lo paga el cliente` (same total, same profit) and leaves
the selector with two indistinguishable options. Told about the collapse, the user chose to remove the option
rather than redefine it, so shipping has exactly two modes.

Also decided: multi-filament is added as a list without changing the existing single-spool field, so no saved
record changes shape; the `Minutos / Horas` selector is reinstated in the labour section; and the
`Mano de obra` summary row is hidden when it is zero.

L13. Independent verification of the workmanship migration (risk items 1 and 3). Confirmed with a live stub that
`calc3d_save_quote` -> `calc3d_quotable_payload` (which returns the payload unmodified) -> `calc3d_save_quote_core`
is the production path, so the redefined function really sits on it. Additive promise confirmed: a row saved
before the migration is byte-identical afterwards and re-derives its original total. The allowance stays free of
workmanship in both implementations. Two blocking defects were found and fixed before committing:

- The workmanship section stayed visible in legacy mode while `values()` dropped its payload, so a user could type
  a rate and minutes and have the cost silently discarded on a successful save. Fixed with `#workmanship-section`
  and a toggle in `toggleMode()`.
- Opening a historical copy did not clear the four inputs, so a record saved before workmanship existed inherited
  the current draft's values and displayed a labour cost it was never saved with, violating S7. Fixed with
  `clearWorkmanship()` before the assignment loop.

L12. Advisory kept, with a mitigation. JavaScript rounds binary floats (`Math.round(v*100)/100`) while PostgreSQL
rounds exact numerics half-up, so `1 min at 60.3 CLP/h` yields 1.00 in the browser and 1.01 in the database. The
divergence predates this work (`labor` has the same shape) but was unreachable from the UI because those inputs
are hidden. The workmanship inputs are therefore `step="1"`: with whole CLP and whole minutes the divergence is
arithmetically impossible. The domain still accepts fractional minutes for callers that need them.

L11. Advisory not addressed here: `tests/supabase-quote-integrity.test.mjs` applies 4 of the 15 migrations, so it
exercises the direct-core wrapper and never `calc3d_quotable_payload`. The suite would still pass if the core had
fallen off the production path. Verified by hand this time; worth closing properly in its own unit.

L10. Defect found and fixed during T1 verification. The first workbench CSS added
`@media (max-width: 750px) { .row-pair { grid-template-columns: minmax(0, 1fr); } }`, which collapsed locally
paired controls onto separate rows on phones. In `HEAD` `.row-pair` never collapsed, and the paired-alignment
requirement (same top, height and width for a type and its value) applies at every width. The rule was removed
rather than relaxing the two webkit-phone assertions that caught it.

L9. Deliberate deviation from the artboard in S2: the artboard shows a `Minutos / Horas` unit selector beside the
hourly rate. It is not implemented. A single selector that reinterprets three separate time fields makes both the
entered value and the saved record ambiguous, and the artboard itself shows `Minutos` selected. The three fields
were therefore labelled explicitly in minutes. SUPERSEDED by L14: the user asked for the selector. The stored
value stays unambiguous because the domain always receives minutes; the selector only changes how the three
numbers are entered, and the chosen unit is kept in the form snapshot so reopening a copy shows what was typed.

L8. The user authorised extending the SQL integrity function and confirmed there are REAL saved quotations in
production. Every migration for S2, S3 and S4 must therefore be additive only: no rewrite of existing rows, no
change to how an existing record validates or is re-derived, and a regression check proving a record saved before
the migration still validates and still yields its original stored total afterwards.

L7. BLOCKER for T2, T3 and T4. The cost arithmetic is duplicated in PostgreSQL. `public.calc3d_*` in
`supabase/migrations/202610260002_calc3d_quote_integrity.sql` revalidates every quotation on save: it accepts only
a closed list of numeric input keys (lines 59-62), **recomputes the whole breakdown server-side and discards the
client's financial values** (lines 83-92), and `202610210001_calc3d_storage.sql:150` additionally pins the
reference breakdown to exactly `material, electricity, wear, allowance, maintenance, labor, extras`.

Consequence: a cost added only in JavaScript is silently dropped on save. The page would show one total and the
stored record would hold a smaller one. Every new cost in S2, S3 and S4 therefore needs a matching SQL migration
that extends the validated input list, computes the same amount server-side, and adds the key to the breakdown,
while existing records without those keys keep validating. That is a database migration touching a security
function: high risk, items 1 and 3.

L6. `tests/e2e/obsolete-summary-costs.pw.mjs` documents an earlier product decision: labour and maintenance were
removed from the current calculation and survive only as a historical subtotal. Reintroducing labour as a current
cost (L2) reverses that decision for new quotations only; historical records keep the `Costos históricos` row and
its `$90` fixture behaviour unchanged.

L5. The current calculator has a verified requirement that the whole page fits without scrolling at 1280x800
(`scrollHeight <= 800` in `tests/e2e/compact-calculator.pw.mjs`, `field-pair-alignment.pw.mjs`,
`adjustment-alignment.pw.mjs` and `production-extra-only.pw.mjs`). The workbench artboard is a tall vertical
layout and cannot satisfy it. The user decided to replace the requirement rather than compress the design: the
form may scroll, and instead the summary panel must stay visible at all times at 1280x800. Those four suites are
rewritten to assert the new requirement; they are not weakened or removed.

L4. `PRODUCT.md` currently states the existing calculator UI is the visual reference to preserve. This redesign
supersedes that for the calculator page; PRODUCT.md must be updated as part of the last work unit.
