# Brand activation

Let the administrator choose which filament brands are available for quoting, without deleting anything.
The catalogue holds about 1.127 spools across 10 brands; the owner wants to work with BAMBU LAB and ESUN for
now and change that later.

## Specs

S1. A brand carries an explicit quotable state. An administrator turns it on and off from the `03 / Marcas`
section of `settings.html`, one control per brand, and the change is reversible at any time. Nothing is deleted
and no spool profile is modified.

S2. A spool whose brand is not quotable does not appear in the calculator's spool list, nor in the extra filament
rows. Brands with no explicit state are quotable, so today's behaviour is unchanged until the administrator
turns one off.

S3. This is NOT the existing brand archive. `calc3d_archive_brand` only hides a brand from the maintenance
selector and deliberately keeps its spools quotable; `tests/e2e/catalog-archive.pw.mjs` pins that. The two states
are independent and neither replaces the other.

S4. Only an administrator may change it, consistent with the catalogue writes already restricted to admins. A
member sees the resulting catalogue but has no control to change it.

S5. A saved quotation is never rewritten. Opening a historical copy whose brand later became non-quotable keeps
its stored spool, its stored cost and its existing "no disponible" treatment, exactly as it behaves today when a
spool leaves the catalogue.

## Tasks

| ID | Specs | Route | Commit |
|---|---|---|---|
| T1 | S1, S2 | Domain filter in `src/ui/spool-catalog.mjs`, node tests | b3e58e4 |
| T2 | S1, S4 | SQL migration: quotable column on `calc3d_brands` + admin-only RPC | b3e58e4 |
| T3 | S1, S4 | Settings UI and repository wiring | 466872b |
| T4 | S2, S5 | e2e: calculator hides non-quotable spools, historical copy unaffected | 466872b |

Slice boundary: `b3e58e4` holds the data and domain decision (295 lines), `466872b` the settings
control and the e2e (417 lines). Both exceed one 400-line slice together, so they are reviewed as two.

## Log

L1. User request, verbatim: «por marca solo quiero trabajar por bambu lab y esum Pero necesito poder decir con
qué marca quiero trabajar por si llega otra. No sé, alguna parte de la web que yo pueda decir: "Esta marca está
inactiva y las que no". Y no borres nada. Solo quiero, por ahora, trabajar con esas dos marcas.»

L2. Exploration result. The runtime catalogue does NOT come from `data/shared-supplier-catalog.json`, which
`docs/shared-spool-catalog.md:9` declares a superseded artefact. It comes from `calc3d_spool_profiles` through
`spoolProfiles.listCatalog()` (`src/app.mjs:675-681`), read without an owner filter
(`src/data/supabase.mjs:316-318`). Brands live in `calc3d_brands` and are used only to project a name and a
colour (`src/ui/brand-display.mjs:4-20`), never as a filter. No active/enabled/visible flag exists for the
catalogue in use.

L3. The existing archive does not serve this purpose. `calc3d_archive_brand` sets `archived_at` on the brand row
only (`supabase/migrations/202610230003_calc3d_catalog_archive.sql:6-21`) and the calculator filters
`!profile.archivedAt` per spool (`src/ui/spool-catalog.mjs:9`), never by brand. Reusing it would contradict a
pinned product decision, so the quotable state is a separate concept.

L4. User decisions: a historical copy keeps its stored values with the treatment it already has; the control
lives in Settings beside the existing brand maintenance; and brand activation ships before the filament picker
dialog, because reducing the catalogue from 1.127 to about 527 spools may change how much dialog is needed.

L6. Verification state at commit time. `npm test` passes 247 of 247, including the brand repository
and the isolated PostgreSQL RLS suites, so S1, S2 and S4 are covered by executed tests. The Playwright
e2e for S2 and S5 (`tests/e2e/brand-quotable.pw.mjs`) was NOT executed: the local Supabase stack on
127.0.0.1:54321 is down and neither the `supabase` CLI nor Docker is installed in this environment. It
is written and committed, not proven. Risk: item 3 — `brandColumns` and the shared `brand()` row
mapper are consumed by the existing brand maintenance paths, which the passing brand suites cover.

L5. Collateral finding, not addressed here: `brands.list()` reads `calc3d_brands` without an owner filter
(`src/data/supabase.mjs:224-226`) while `docs/shared-spool-catalog.md:3` claims the legacy lists still filter by
owner, so the brand maintainer may be listing other accounts' brands. Unverified at runtime; worth its own look.
