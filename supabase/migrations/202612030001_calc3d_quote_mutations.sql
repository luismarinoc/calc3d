-- S7/S8: a saved quotation gains a controlled update path and a real delete path.
-- Additive and closed. The table keeps exactly the privileges it had — `grant select` to
-- authenticated and nothing else — and gains no write policy: both operations travel only
-- through SECURITY DEFINER RPCs that scope every statement to `owner_id = auth.uid()`.
-- Direct UPDATE/DELETE from a client role therefore still fails with 42501, and no member
-- can reach another owner's quotation.
--
-- `updated_at` is nullable and stays NULL for every row that already exists: `saved_at` is the
-- issue date the printed sheet uses and must never move, and back-filling `updated_at = saved_at`
-- would assert a modification that never happened. NULL means "never modified"; the client reads
-- the issue date in that case. `revision` starts at 1 for existing rows and is the same optimistic
-- token the brands already use (202610230001), so a second tab cannot silently overwrite a change.
-- Neither column rewrites or re-derives a single stored value.
begin;
alter table public.calc3d_quotes add column updated_at timestamptz;
alter table public.calc3d_quotes add column revision bigint not null default 1
  check (revision between 1 and 9007199254740991);

-- The validation and the whole server-side derivation move here verbatim from
-- calc3d_save_quote_core (202611280003), so the update path cannot drift from the insert path.
-- This function reads nothing and writes nothing: it maps a payload to the authoritative result.
create function public.calc3d_quote_result(payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare k text; input jsonb := payload->'input';
declare mode text := coalesce(payload->'form'->>'calculationMode', 'legacy'); purpose text;
declare n numeric; vals jsonb := '{}'::jsonb; selected jsonb; quantity numeric;
declare duration numeric; material numeric; electricity numeric; wear numeric; allowance numeric := 0;
declare depreciation numeric; maintenance numeric; labor numeric; extras numeric; raw_total numeric;
declare workmanship numeric := 0; packaging numeric := 0;
declare shipping numeric := 0; shipping_payer text := 'reference'; paid_by_client boolean := false;
declare client_total numeric := 0;
declare filaments jsonb; has_filaments boolean := false; entry jsonb; entry_index int;
declare filament_cost numeric := 0; filament_weight numeric := 0; filament_grams numeric := 0;
declare total numeric; base numeric := 0; discount numeric := 0; surcharge numeric := 0; final numeric := 0;
declare breakdown jsonb; result jsonb; reference_mode boolean;
begin
  if jsonb_typeof(payload) <> 'object' or jsonb_typeof(payload->'form') <> 'object' or
     jsonb_typeof(input) <> 'object' or jsonb_typeof(payload->'result') <> 'object' or
     coalesce(input->>'purpose' not in ('sale', 'internal', 'gift'), true) or
     payload->'form'->>'purpose' is distinct from input->>'purpose' or
     jsonb_typeof(payload->'title') <> 'string' or length(btrim(payload->>'title')) = 0 or
     jsonb_typeof(payload->'spoolId') <> 'string' or length(btrim(payload->>'spoolId')) = 0 or
     jsonb_typeof(payload->'client') <> 'object' then
    raise exception 'Invalid quote snapshot' using errcode = '23514'; end if;
  foreach k in array array['name', 'phone', 'email'] loop
    if jsonb_typeof(payload->'client'->k) <> 'string' or payload->'client'->>k <> btrim(payload->'client'->>k) or
       length(payload->'client'->>k) > (case k when 'name' then 120 when 'phone' then 30 else 254 end) then
      raise exception 'Invalid quote client' using errcode = '23514'; end if;
  end loop;
  if (payload->'client'->>'phone' <> '' and (length(payload->'client'->>'phone') < 3 or
      payload->'client'->>'phone' !~ '^[+()0-9[:space:].-]+$')) or
     (payload->'client'->>'email' <> '' and payload->'client'->>'email' !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') or
     (jsonb_typeof(payload->'result'->'breakdown') <> 'object') then
    raise exception 'Invalid quote client or breakdown' using errcode = '23514'; end if;
  if mode not in ('legacy', 'reference') or
     (mode = 'legacy' and (input ? 'replacementCost' or input ? 'replacementLifetimeHours' or input ? 'errorPercent')) then
    raise exception 'Invalid quote calculation mode' using errcode = '23514'; end if;
  reference_mode := mode = 'reference'; purpose := input->>'purpose';
  -- Preserve the submitted result's structural/type contract while discarding its financial values.
  foreach k in array (case when reference_mode then
      array['material', 'electricity', 'wear', 'allowance', 'maintenance', 'labor', 'extras']
    else array['material', 'electricity', 'depreciation', 'maintenance', 'labor', 'extras'] end) loop
    if not coalesce(case when reference_mode then public.calc3d_safe_cents(payload->'result'->'breakdown'->k)
                            else public.calc3d_safe_clp(payload->'result'->'breakdown'->k) end, false) then
      raise exception 'Invalid quote breakdown' using errcode = '23514'; end if;
  end loop;
  -- Workmanship and packaging stay optional in the submitted breakdown: clients predating them omit the keys.
  -- The multi-filament list adds no breakdown key: it only changes how `material` is derived.
  foreach k in array array['workmanship', 'packaging'] loop
    if reference_mode and payload->'result'->'breakdown' ? k and
       not coalesce(public.calc3d_safe_cents(payload->'result'->'breakdown'->k), false) then
      raise exception 'Invalid quote breakdown' using errcode = '23514'; end if;
  end loop;
  if (reference_mode and payload->'result'->'breakdown' ? 'depreciation') or
     (not reference_mode and (payload->'result'->'breakdown' ? 'wear' or payload->'result'->'breakdown' ? 'allowance')) then
    raise exception 'Invalid quote breakdown shape' using errcode = '23514'; end if;
  foreach k in array array['totalCost', 'internalCost', 'basePrice', 'discountAmount',
                          'surchargeAmount', 'finalPrice', 'commercialProfit'] loop
    if not coalesce(case when reference_mode then public.calc3d_safe_cents(payload->'result'->k)
                            else public.calc3d_safe_clp(payload->'result'->k) end, false) then
      raise exception 'Invalid quote financial result' using errcode = '23514'; end if;
  end loop;
  -- The submitted shipping fields are optional and, like every financial value, are discarded and re-derived.
  if reference_mode then
    foreach k in array array['shippingAmount', 'clientTotal'] loop
      if payload->'result' ? k and not coalesce(public.calc3d_safe_cents(payload->'result'->k), false) then
        raise exception 'Invalid quote financial result' using errcode = '23514'; end if;
    end loop;
    if payload->'result' ? 'shippingPaidByClient' and
       jsonb_typeof(payload->'result'->'shippingPaidByClient') <> 'boolean' then
      raise exception 'Invalid quote financial result' using errcode = '23514'; end if;
    -- The submitted total weight is optional for clients predating it, and is re-derived like every amount.
    if payload->'result' ? 'filamentGrams' and
       not coalesce(public.calc3d_safe_cents(payload->'result'->'filamentGrams'), false) then
      raise exception 'Invalid quote financial result' using errcode = '23514'; end if;
  end if;
  if purpose = 'gift' and not coalesce(case when reference_mode then public.calc3d_safe_cents(payload->'result'->'giftCost')
                                     else public.calc3d_safe_clp(payload->'result'->'giftCost') end, false) then
    raise exception 'Inconsistent quote financial result' using errcode = '23514'; end if;
  if jsonb_typeof(input->'spool') <> 'object' then
    raise exception 'Invalid quote input' using errcode = '23514'; end if;
  -- Validate all arithmetic operands before casting; optional values have the same zero defaults as the calculators.
  foreach k in array array['purchasePrice', 'netWeightGrams', 'grams', 'hours', 'minutes', 'watts',
    'electricityPricePerKwh', 'depreciationPerHour', 'maintenancePerHour', 'laborMinutes',
    'laborRatePerHour', 'extraProductionCost', 'markupPercent', 'replacementCost',
    'replacementLifetimeHours', 'errorPercent', 'multiplier', 'postProcessingMinutes',
    'packagingMinutes', 'customerSupportMinutes', 'workmanshipRatePerHour',
    'packagingCost', 'shippingCost'] loop
    if (k in ('replacementCost', 'replacementLifetimeHours', 'errorPercent', 'multiplier',
       'postProcessingMinutes', 'packagingMinutes', 'customerSupportMinutes',
       'workmanshipRatePerHour', 'packagingCost', 'shippingCost') and not reference_mode) or
       (k in ('depreciationPerHour', 'markupPercent') and reference_mode) or
       (k = 'multiplier' and purpose <> 'sale') then continue; end if;
    selected := case when k in ('purchasePrice', 'netWeightGrams') then input->'spool'->k else input->k end;
    if selected is null and k in ('depreciationPerHour', 'maintenancePerHour', 'laborMinutes',
       'laborRatePerHour', 'extraProductionCost', 'markupPercent', 'postProcessingMinutes',
       'packagingMinutes', 'customerSupportMinutes', 'workmanshipRatePerHour',
       'packagingCost', 'shippingCost') then selected := '0'::jsonb; end if;
    if jsonb_typeof(selected) is distinct from 'number' then
      raise exception 'Invalid quote input' using errcode = '23514'; end if;
    n := (selected #>> '{}')::numeric;
    if n < 0 or n > 9007199254740991 or
       (k in ('netWeightGrams', 'replacementLifetimeHours', 'multiplier') and n = 0) or
       (k in ('hours', 'minutes') and n <> trunc(n)) or (k = 'minutes' and n > 59) then
      raise exception 'Invalid quote input' using errcode = '23514'; end if;
    vals := vals || pg_catalog.jsonb_build_object(k, n);
  end loop;
  -- An optional list of 1 to 4 filaments, reference mode only; legacy gains no input and ignores the key.
  -- The ceiling is enforced here, not by the form. Absent means the single spool, exactly as before.
  if reference_mode and input ? 'filaments' then
    filaments := input->'filaments';
    if jsonb_typeof(filaments) <> 'array' or pg_catalog.jsonb_array_length(filaments) < 1 or
       pg_catalog.jsonb_array_length(filaments) > 4 then
      raise exception 'Invalid quote input' using errcode = '23514'; end if;
    for entry, entry_index in
      select value, ordinality - 1 from pg_catalog.jsonb_array_elements(filaments) with ordinality loop
      if jsonb_typeof(entry) <> 'object' then
        raise exception 'Invalid quote input' using errcode = '23514'; end if;
      -- The three numeric fields carry exactly the spool's own rules: net weight above zero, the rest non-negative.
      foreach k in array array['purchasePrice', 'netWeightGrams', 'grams'] loop
        selected := entry->k;
        if jsonb_typeof(selected) is distinct from 'number' then
          raise exception 'Invalid quote input' using errcode = '23514'; end if;
        n := (selected #>> '{}')::numeric;
        if n < 0 or n > 9007199254740991 or (k = 'netWeightGrams' and n = 0) then
          raise exception 'Invalid quote input' using errcode = '23514'; end if;
      end loop;
      -- The first entry repeats the single spool, so it is never allowed to contradict it: one truth, plus a check.
      if entry_index = 0 and
         ((entry->>'purchasePrice')::numeric <> (vals->>'purchasePrice')::numeric or
          (entry->>'netWeightGrams')::numeric <> (vals->>'netWeightGrams')::numeric or
          (entry->>'grams')::numeric <> (vals->>'grams')::numeric) then
        raise exception 'Invalid quote input' using errcode = '23514'; end if;
      filament_cost := filament_cost + (entry->>'purchasePrice')::numeric /
        (entry->>'netWeightGrams')::numeric * (entry->>'grams')::numeric;
      filament_weight := filament_weight + (entry->>'grams')::numeric;
    end loop;
    has_filaments := true;
  end if;
  -- Exactly two shipping payers; absent means `reference`, so older clients keep working. Legacy gains no input.
  if reference_mode then
    if input ? 'shippingPayer' and jsonb_typeof(input->'shippingPayer') <> 'string' then
      raise exception 'Invalid quote input' using errcode = '23514'; end if;
    shipping_payer := coalesce(input->>'shippingPayer', 'reference');
    if shipping_payer not in ('reference', 'client') then
      raise exception 'Invalid quote input' using errcode = '23514'; end if;
    paid_by_client := shipping_payer = 'client';
  end if;
  duration := (vals->>'hours')::numeric + (vals->>'minutes')::numeric / 60;
  material := (vals->>'purchasePrice')::numeric / (vals->>'netWeightGrams')::numeric * (vals->>'grams')::numeric;
  electricity := (vals->>'watts')::numeric / 1000 * duration * (vals->>'electricityPricePerKwh')::numeric;
  maintenance := (vals->>'maintenancePerHour')::numeric * duration;
  labor := (vals->>'laborMinutes')::numeric / 60 * (vals->>'laborRatePerHour')::numeric;
  extras := (vals->>'extraProductionCost')::numeric;
  if reference_mode then
    -- Material is the sum over the list when it is present, each entry at its own price per gram,
    -- and the untouched single-spool amount when it is absent.
    if has_filaments then material := filament_cost; end if;
    filament_grams := round((case when has_filaments then filament_weight else (vals->>'grams')::numeric end), 2);
    wear := (vals->>'replacementCost')::numeric / (vals->>'replacementLifetimeHours')::numeric * duration;
    -- The allowance covers the printed inputs only; human time is not an estimation error.
    allowance := (material + electricity + wear) * (vals->>'errorPercent')::numeric / 100;
    workmanship := ((vals->>'postProcessingMinutes')::numeric + (vals->>'packagingMinutes')::numeric +
      (vals->>'customerSupportMinutes')::numeric) / 60 * (vals->>'workmanshipRatePerHour')::numeric;
    -- Packaging is an ordinary seller cost, so the multiplier applies to it; shipping never is a cost.
    packaging := (vals->>'packagingCost')::numeric;
    shipping := round((vals->>'shippingCost')::numeric, 2);
    raw_total := material + electricity + wear + allowance + workmanship + packaging + maintenance + labor + extras;
    breakdown := pg_catalog.jsonb_build_object('material', round(material, 2), 'electricity', round(electricity, 2),
      'wear', round(wear, 2), 'allowance', round(allowance, 2), 'workmanship', round(workmanship, 2),
      'packaging', round(packaging, 2), 'maintenance', round(maintenance, 2), 'labor', round(labor, 2),
      'extras', round(extras, 2));
    total := round(raw_total, 2);
  else
    depreciation := (vals->>'depreciationPerHour')::numeric * duration;
    breakdown := pg_catalog.jsonb_build_object('material', round(material), 'electricity', round(electricity),
      'depreciation', round(depreciation), 'maintenance', round(maintenance), 'labor', round(labor), 'extras', round(extras));
    total := round((breakdown->>'material')::numeric + (breakdown->>'electricity')::numeric +
      (breakdown->>'depreciation')::numeric + (breakdown->>'maintenance')::numeric +
      (breakdown->>'labor')::numeric + (breakdown->>'extras')::numeric);
  end if;
  if total < 0 or total > (case when reference_mode then 90071992547409.91 else 9007199254740991 end) or
     exists (select 1 from pg_catalog.jsonb_each(breakdown) b where (b.value #>> '{}')::numeric >
       (case when reference_mode then 90071992547409.91 else 9007199254740991 end)) then
    raise exception 'Inconsistent quote financial result' using errcode = '23514'; end if;
  if purpose = 'sale' then
    base := round((case when reference_mode then raw_total * (vals->>'multiplier')::numeric
      else total * (1 + (vals->>'markupPercent')::numeric / 100) end),
      case when reference_mode then 2 else 0 end);
  end if;
  foreach k in array array['discount', 'surcharge'] loop
    selected := input->k; if selected is null then continue; end if;
    if jsonb_typeof(selected) is distinct from 'object' or
       coalesce(selected->>'type' not in ('amount', 'percent'), true) or
       jsonb_typeof(selected->'value') is distinct from 'number' then
      raise exception 'Invalid quote adjustment' using errcode = '23514'; end if;
    quantity := (selected->>'value')::numeric;
    if quantity < 0 or quantity > 9007199254740991 or (purpose <> 'sale' and quantity <> 0) or
       (k = 'discount' and ((selected->>'type' = 'percent' and quantity > 100) or
        (selected->>'type' = 'amount' and (case when reference_mode then round(quantity, 2) > base else quantity > base end)))) then
      raise exception 'Invalid quote adjustment' using errcode = '23514'; end if;
    n := round((case when selected->>'type' = 'amount' then quantity else base * quantity / 100 end),
      case when reference_mode then 2 else 0 end);
    if k = 'discount' then discount := n; else surcharge := n; end if;
  end loop;
  if purpose = 'sale' then final := base - discount + surcharge; end if;
  -- Shipping is added after the multiplier, so the profit is unchanged and the amount is passed through exactly.
  if reference_mode and purpose = 'sale' then
    client_total := round(final + (case when paid_by_client then shipping else 0 end), 2);
  end if;
  if base > (case when reference_mode then 90071992547409.91 else 9007199254740991 end) or
     discount > (case when reference_mode then 90071992547409.91 else 9007199254740991 end) or
     surcharge > (case when reference_mode then 90071992547409.91 else 9007199254740991 end) or
     final < total and purpose = 'sale' or final > (case when reference_mode then 90071992547409.91 else 9007199254740991 end) or
     shipping > 90071992547409.91 or client_total > 90071992547409.91 or
     filament_grams < 0 or filament_grams > 90071992547409.91 then
    raise exception 'Inconsistent quote financial result' using errcode = '23514'; end if;
  result := pg_catalog.jsonb_build_object('breakdown', breakdown, 'totalCost', total,
    'internalCost', case when purpose = 'internal' then total else 0 end,
    'basePrice', base, 'discountAmount', discount, 'surchargeAmount', surcharge,
    'finalPrice', final, 'commercialProfit', case when purpose = 'sale' then round(final - total, case when reference_mode then 2 else 0 end) else 0 end);
  if reference_mode then result := result || pg_catalog.jsonb_build_object(
    'filamentGrams', filament_grams,
    'shippingAmount', shipping, 'shippingPaidByClient', paid_by_client, 'clientTotal', client_total); end if;
  if purpose = 'gift' then result := result || pg_catalog.jsonb_build_object('giftCost', total); end if;
  return result;
end $$;
revoke all on function public.calc3d_quote_result(jsonb) from public, anon, authenticated;

-- Same order of operations as before: authenticate, validate and derive, then consume one folio
-- and insert. Only the derivation moved out, so the insert path's values, SQLSTATEs and messages
-- are the ones it already had.
create or replace function public.calc3d_save_quote_core(payload jsonb) returns public.calc3d_quotes
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.calc3d_quotes; result jsonb; serial bigint;
begin
  if uid is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  result := public.calc3d_quote_result(payload);
  insert into public.calc3d_quote_counters (owner_id, next_number) values (uid, 2)
    on conflict (owner_id) do update set next_number = public.calc3d_quote_counters.next_number + 1
    returning next_number - 1 into serial;
  insert into public.calc3d_quotes (owner_id, number, client, title, spool_id, form, input, result)
    values (uid, 'COT-' || lpad(serial::text, greatest(6, length(serial::text)), '0'), payload->'client', payload->>'title',
            payload->>'spoolId', payload->'form', payload->'input', result) returning * into r;
  return r;
end $$;

-- The update overwrites the snapshot in place, as the owner asked: no version rows, no new folio.
-- `id`, `owner_id`, `number` and `saved_at` are absent from the SET list, so the folio never changes
-- and the counter is never touched. The payload is validated and re-derived before the write, so an
-- invalid payload leaves the row exactly as it was. `owner_id = uid` is part of the predicate:
-- another owner's quotation matches nothing and is reported as a revision conflict, which also
-- avoids turning the RPC into an existence oracle for rows the caller cannot read.
create function public.calc3d_update_quote_core(quote_id uuid, payload jsonb, expected_revision bigint)
returns public.calc3d_quotes
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.calc3d_quotes; derived jsonb;
begin
  if uid is null then raise exception 'Authentication required' using errcode = '28000'; end if;
  if quote_id is null or expected_revision is null or expected_revision <= 0 or
     expected_revision >= 9007199254740991 then
    raise exception 'Invalid quote update' using errcode = '23514'; end if;
  derived := public.calc3d_quote_result(payload);
  update public.calc3d_quotes set client = payload->'client', title = payload->>'title',
    spool_id = payload->>'spoolId', form = payload->'form', input = payload->'input',
    result = derived, revision = revision + 1, updated_at = pg_catalog.now()
    where id = quote_id and owner_id = uid and revision = expected_revision returning * into r;
  if not found then raise exception 'Quote revision conflict' using errcode = '40001'; end if;
  return r;
end $$;
revoke all on function public.calc3d_update_quote_core(uuid,jsonb,bigint) from public, anon, authenticated;

-- One admission path for every quote write. This is the body the deployed calc3d_save_quote
-- already had (202611040001): membership admission, then the forged price/weight guard for a
-- foreign existing profile, then the pending-reference check. Factoring it keeps the update from
-- becoming a second, weaker door into the same table.
create function public.calc3d_quote_admission(payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare identity text := payload->>'spoolId'; p public.calc3d_spool_profiles; submitted jsonb;
begin
  if not coalesce((public.calc3d_access_status()->>'allowed')::boolean, false) then
    raise exception 'Calc3D access denied' using errcode = '28000'; end if;
  if identity ~* '^profile:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select * into p from public.calc3d_spool_profiles where id = substr(identity, 9)::uuid for share;
    if found and p.owner_id <> auth.uid() then
      submitted := payload->'input'->'spool';
      if p.archived_at is not null or
         jsonb_typeof(submitted->'purchasePrice') is distinct from 'number' or
         jsonb_typeof(submitted->'netWeightGrams') is distinct from 'number' or
         not coalesce(public.calc3d_safe_clp(submitted->'purchasePrice'), false) or
         (submitted->>'netWeightGrams')::numeric <= 0 or
         (submitted->>'netWeightGrams')::numeric > 9007199254740991 or
         (submitted->>'purchasePrice')::numeric <> p.purchase_price or
         (submitted->>'netWeightGrams')::numeric <> p.net_weight_grams then
        raise exception 'Catalog spool is not quotable' using errcode = '23514'; end if;
    end if;
  end if;
  return public.calc3d_quotable_payload(payload);
end $$;
revoke all on function public.calc3d_quote_admission(jsonb) from public, anon, authenticated;

create or replace function public.calc3d_save_quote(payload jsonb) returns public.calc3d_quotes
language plpgsql security definer set search_path = '' as $$
begin
  return public.calc3d_save_quote_core(public.calc3d_quote_admission(payload));
end $$;

create function public.calc3d_update_quote(quote_id uuid, payload jsonb, expected_revision bigint)
returns public.calc3d_quotes
language plpgsql security definer set search_path = '' as $$
begin
  return public.calc3d_update_quote_core(quote_id, public.calc3d_quote_admission(payload), expected_revision);
end $$;

-- Real deletion, not a cancellation: the row leaves the history and the database. The folio stays
-- consumed because the owner counter is deliberately not touched here, so no later quotation can
-- reuse the number. Admission and owner scoping are the same as the update's.
create function public.calc3d_delete_quote(quote_id uuid, expected_revision bigint)
returns public.calc3d_quotes
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.calc3d_quotes;
begin
  if not coalesce((public.calc3d_access_status()->>'allowed')::boolean, false) then
    raise exception 'Calc3D access denied' using errcode = '28000'; end if;
  if quote_id is null or expected_revision is null or expected_revision <= 0 or
     expected_revision >= 9007199254740991 then
    raise exception 'Invalid quote deletion' using errcode = '23514'; end if;
  delete from public.calc3d_quotes
    where id = quote_id and owner_id = uid and revision = expected_revision returning * into r;
  if not found then raise exception 'Quote revision conflict' using errcode = '40001'; end if;
  return r;
end $$;
revoke all on function public.calc3d_save_quote(jsonb),
  public.calc3d_update_quote(uuid,jsonb,bigint), public.calc3d_delete_quote(uuid,bigint)
  from public, anon, authenticated;
grant execute on function public.calc3d_save_quote(jsonb),
  public.calc3d_update_quote(uuid,jsonb,bigint), public.calc3d_delete_quote(uuid,bigint)
  to authenticated;

-- The deletion is recorded by the audit capture the inserts already use, so the event keeps the
-- same actor verification, the same minimal shape and the same 180-day retention. A deleted
-- quotation is identified by its folio, not by the id of a row that no longer exists, and the
-- event survives it: calc3d_audit_private.events has no reference to calc3d_quotes.
-- The only new branch is 'quote' + DELETE; no existing trigger can reach it, so every other
-- subject and operation keeps the action, target and outcome it had.
create or replace function calc3d_audit_private.capture() returns trigger
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); address text; subject text; operation text;
declare target text; old_archive timestamptz; new_archive timestamptz;
begin
  -- Do not attribute service/owner maintenance to an application user unless a
  -- verified, unique confirmed Auth row matches the claimed UID.
  select pg_catalog.lower(pg_catalog.btrim(u.email)) into address from auth.users u
    where u.id = uid and u.email_confirmed_at is not null and
      (select count(*) from auth.users v where v.email_confirmed_at is not null
        and pg_catalog.lower(pg_catalog.btrim(v.email)) = pg_catalog.lower(pg_catalog.btrim(u.email))) = 1;
  if address is null then uid := null; end if;
  subject := TG_ARGV[0];
  if subject = 'membership' then
    select i.user_id::text into target from public.calc3d_member_identities i
      where i.email = (case when TG_OP = 'DELETE' then OLD.email else NEW.email end);
    operation := case when TG_OP = 'INSERT' then 'invited'
      when NEW.active and not OLD.active then 'activated'
      when not NEW.active and OLD.active then 'deactivated' else null end;
  elsif subject = 'identity' then
    target := case when TG_OP = 'DELETE' then OLD.user_id::text else NEW.user_id::text end;
    operation := case when TG_OP = 'UPDATE' and OLD.pending and not NEW.pending and NEW.user_id is not null
      then 'claimed' else null end;
  else
    if subject = 'printers' then
      target := case when TG_OP = 'DELETE' then OLD.owner_id::text else NEW.owner_id::text end;
    else
      target := case when TG_OP = 'DELETE' then OLD.id::text else NEW.id::text end;
    end if;
    if subject in ('brand', 'profile') then
      old_archive := case when TG_OP = 'UPDATE' then OLD.archived_at else null end;
      new_archive := case when TG_OP <> 'DELETE' then NEW.archived_at else null end;
      operation := case when TG_OP = 'UPDATE' and old_archive is null and new_archive is not null
        then 'archived' when TG_OP = 'INSERT' then 'created' when TG_OP = 'UPDATE' then 'updated' else null end;
    elsif subject = 'quote' and TG_OP = 'DELETE' then
      target := OLD.number; operation := 'deleted';
    else
      operation := case when TG_OP = 'INSERT' or TG_OP = 'UPDATE' then 'saved' else null end;
    end if;
  end if;
  if operation is not null then
    insert into calc3d_audit_private.events (actor_id, actor_email, action, target_type, target_id, outcome)
      values (uid, address, subject || '.' || operation, subject, target, 'committed');
  end if;
  return case when TG_OP = 'DELETE' then OLD else NEW end;
end $$;
create trigger calc3d_audit_quote_deleted after delete on public.calc3d_quotes
  for each row execute function calc3d_audit_private.capture('quote');
commit;
