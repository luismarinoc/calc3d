# Calc3D product context

Register: product. Calc3D is an owner-scoped, Spanish-language 3D-print quotation and test-inventory tool using CLP.

The Calculator was redesigned as a workbench: numbered sections stacked vertically, each with its own running subtotal beside its name, and a summary panel that stays visible while the form scrolls. `design/calculator-redesign/03-mesa-de-trabajo.html` is the chosen artboard and `design/system.md` is the token source. The Settings interface keeps its existing visual language; extend the workbench pattern rather than reintroducing the three-column grid it replaced.

## Confirmed workflow

A quotation prices material, production time, the operator's own time, and packaging. Shipping is reported
beside those costs but never becomes one: it carries no sale multiplier and, when the client pays it, is added
after the price so the quoted profit stays the profit on the work. The sale price is a multiplier of the cost,
not a margin. VAT and piece count are deliberately out of scope. A quotation can be taken away as a PDF through
the browser's own print-to-PDF; no PDF dependency is used.

The cost arithmetic is duplicated in PostgreSQL: `public.calc3d_save_quote_core` revalidates and recomputes every
quotation on save and discards the client's financial values. A cost added only in JavaScript is therefore
dropped silently on save. Any new cost needs a matching additive migration.

An authorized account maintains printer settings, spool presentations and quotations. A separate brand maintainer lets the owner explicitly save a brand name and representative color. A spool profile selects a brand by stable identity and separately stores a readable filament color name with an optional representative sample. Both pickers distinguish the brand marker from the filament sample; unknown or unrepresentable colors do not get an invented sample. Purchases and saved quotations retain historical snapshots and prices.

## Boundaries

Preserve existing Spanish functional copy, familiar controls, owner isolation, explicit saves and current pricing. No new audience, personality, marketing theme, fonts or dependencies have been specified. `design/system.md` holds the token source extracted from the application; artboards and new work use only its values.

Monetary inputs stay whole CLP. JavaScript rounds binary floats while PostgreSQL rounds exact numerics, so a decimal rate can store an amount a cent away from the displayed one, and the stored breakdown would stop adding up to its own total.

`labor` and `maintenance` in a quotation breakdown are retired keys that only carry the meaning of older records. They are shown as a single `Costos históricos` row and must not be reused for a new cost.
