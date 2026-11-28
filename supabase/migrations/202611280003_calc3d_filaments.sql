-- Additive: reference mode gains the optional multi-filament list and the derived filamentGrams. New saves only.
-- Legacy mode, the public admission wrapper, historical rows, and the owner counter are unchanged.
-- Reference payloads without the filament list keep validating and keep their previous total: the single
-- spool arithmetic is untouched, and the list repeats that spool in its first entry rather than replacing it.
begin;
create or replace function public.calc3d_save_quote_core(payload jsonb) returns public.calc3d_quotes
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.calc3d_quotes; k text; input jsonb := payload->'input';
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
declare breakdown jsonb; result jsonb; serial bigint; reference_mode boolean;
begin
  if uid is null then raise exception 'Authentication required' using errcode = '28000'; end if;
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
  insert into public.calc3d_quote_counters (owner_id, next_number) values (uid, 2)
    on conflict (owner_id) do update set next_number = public.calc3d_quote_counters.next_number + 1
    returning next_number - 1 into serial;
  insert into public.calc3d_quotes (owner_id, number, client, title, spool_id, form, input, result)
    values (uid, 'COT-' || lpad(serial::text, greatest(6, length(serial::text)), '0'), payload->'client', payload->>'title',
            payload->>'spoolId', payload->'form', input, result) returning * into r;
  return r;
end $$;
revoke all on function public.calc3d_save_quote_core(jsonb) from public, anon, authenticated;
commit;
