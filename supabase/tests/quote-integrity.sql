\set ON_ERROR_STOP on
set role authenticated;
set request.jwt.claim.sub = 'ab174a71-71c7-4cd7-8a4f-60ebd5f99fd6';
do $$
declare base jsonb := '{"title":"Pieza","spoolId":"s1","client":{"name":"","phone":"","email":""},"form":{"purpose":"sale"},"input":{"purpose":"sale","spool":{"purchasePrice":100,"netWeightGrams":100},"grams":10,"hours":0,"minutes":0,"watts":0,"electricityPricePerKwh":0,"markupPercent":100},"result":{"breakdown":{"material":10,"electricity":0,"depreciation":0,"maintenance":0,"labor":0,"extras":0},"totalCost":10,"internalCost":0,"basePrice":20,"discountAmount":0,"surchargeAmount":0,"finalPrice":20,"commercialProfit":10}}';
-- Reference payload as clients predating the workmanship migration sent it: no workmanship keys at all.
declare ref_no_wm jsonb := '{"title":"Pieza","spoolId":"s1","client":{"name":"","phone":"","email":""},"form":{"purpose":"sale","calculationMode":"reference"},"input":{"purpose":"sale","spool":{"purchasePrice":100,"netWeightGrams":100},"grams":10,"hours":0,"minutes":0,"watts":0,"electricityPricePerKwh":0,"replacementCost":0,"replacementLifetimeHours":1,"errorPercent":10,"multiplier":2},"result":{"breakdown":{"material":10,"electricity":0,"wear":0,"allowance":1,"maintenance":0,"labor":0,"extras":0},"totalCost":11,"internalCost":0,"basePrice":22,"discountAmount":0,"surchargeAmount":0,"finalPrice":22,"commercialProfit":11}}';
declare ref_base jsonb := ref_no_wm || jsonb_build_object(
  'input', ref_no_wm->'input' || '{"postProcessingMinutes":30,"packagingMinutes":0,"customerSupportMinutes":0,"workmanshipRatePerHour":100}'::jsonb,
  'result', ref_no_wm->'result' || jsonb_build_object(
    'breakdown', ref_no_wm->'result'->'breakdown' || '{"workmanship":50}'::jsonb,
    'totalCost', 61, 'basePrice', 122, 'finalPrice', 122, 'commercialProfit', 61));
-- Reference payload carrying the shipping inputs, with a forged shipping result the server must discard.
declare ref_ship jsonb := ref_base || jsonb_build_object(
  'input', ref_base->'input' || '{"packagingCost":5,"shippingCost":3000,"shippingPayer":"client"}'::jsonb,
  'result', ref_base->'result' || jsonb_build_object(
    'breakdown', ref_base->'result'->'breakdown' || '{"packaging":5}'::jsonb,
    'totalCost', 66, 'basePrice', 132, 'finalPrice', 132, 'commercialProfit', 66,
    'shippingAmount', 1, 'shippingPaidByClient', false, 'clientTotal', 7));
-- Reference payload carrying a two-filament list whose first entry repeats the single spool, with a
-- forged material and weight the server must discard: 10 g at 1 CLP/g plus 5 g at 2 CLP/g.
declare ref_fil jsonb := ref_ship || jsonb_build_object(
  'input', ref_ship->'input' ||
    '{"filaments":[{"purchasePrice":100,"netWeightGrams":100,"grams":10},{"purchasePrice":200,"netWeightGrams":100,"grams":5}]}'::jsonb,
  'result', ref_ship->'result' || jsonb_build_object(
    'breakdown', ref_ship->'result'->'breakdown' || '{"material":10}'::jsonb,
    'totalCost', 66, 'basePrice', 132, 'finalPrice', 132, 'commercialProfit', 66, 'filamentGrams', 10));
declare before_rows jsonb; before_counter jsonb; state text; message text; candidate jsonb;
begin
  for candidate in select value from jsonb_array_elements(jsonb_build_array(
    jsonb_set(base, '{input,spool,netWeightGrams}', '0'),
    jsonb_set(base, '{input,hours}', '0.5'),
    jsonb_set(base, '{input,minutes}', '60'),
    jsonb_set(base, '{input,discount}', '{"type":"percent","value":101}'),
    jsonb_set(base, '{input,markupPercent}', '-1'),
    jsonb_set(base, '{input,purpose}', '"gift"'),
    jsonb_set(base, '{input,grams}', '9007199254740992'),
    jsonb_set(base, '{input,discount}', '{"type":"amount","value":30}'))) loop
    select coalesce(jsonb_agg(to_jsonb(q) order by q.number), '[]'::jsonb) into before_rows from public.calc3d_quotes q;
    select coalesce(jsonb_agg(to_jsonb(c) order by c.owner_id), '[]'::jsonb) into before_counter from public.calc3d_quote_counters c;
    begin
      perform public.calc3d_save_quote(candidate);
      raise exception 'invalid input accepted';
    exception when sqlstate '23514' then
      get stacked diagnostics state = returned_sqlstate, message = message_text;
      if state <> '23514' or message not in ('Invalid quote input', 'Invalid quote calculation mode', 'Invalid quote snapshot', 'Invalid quote adjustment', 'Inconsistent quote financial result') then
        raise exception 'unexpected error % %', state, message;
      end if;
    end;
    if (select coalesce(jsonb_agg(to_jsonb(q) order by q.number), '[]'::jsonb) from public.calc3d_quotes q) <> before_rows or
       (select coalesce(jsonb_agg(to_jsonb(c) order by c.owner_id), '[]'::jsonb) from public.calc3d_quote_counters c) <> before_counter then
      raise exception 'rejection mutated public rows or counters'; end if;
  end loop;
  -- Each malformed payload is exercised through the public admission RPC, not the private core.
  <<declare_block>>
  declare
    fault jsonb; expected_message text; failures text := ''; rejected boolean;
  begin
    for fault, expected_message in select value->'payload', value->>'message' from jsonb_array_elements(jsonb_build_array(
      jsonb_build_object('payload', jsonb_set(base, '{input,discount}', '{"value":0}'::jsonb), 'message', 'Invalid quote adjustment'),
      jsonb_build_object('payload', jsonb_set(base, '{input,surcharge}', '{"value":0}'::jsonb), 'message', 'Invalid quote adjustment'),
      jsonb_build_object('payload', jsonb_set(base, '{input,discount}', '{"type":null,"value":0}'::jsonb), 'message', 'Invalid quote adjustment'),
      jsonb_build_object('payload', jsonb_set(base, '{input,surcharge}', '{"type":"bad","value":0}'::jsonb), 'message', 'Invalid quote adjustment'),
      jsonb_build_object('payload', jsonb_set(base, '{result}', '{}'::jsonb), 'message', 'Invalid quote breakdown'),
      jsonb_build_object('payload', jsonb_set(base, '{result,breakdown}', '{}'::jsonb), 'message', 'Invalid quote breakdown'),
      jsonb_build_object('payload', jsonb_set(base, '{result,finalPrice}', '"bad"'::jsonb), 'message', 'Invalid quote financial result'),
      jsonb_build_object('payload', jsonb_set(ref_base, '{input,workmanshipRatePerHour}', '-1'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_base, '{input,postProcessingMinutes}', '"30"'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_base, '{input,packagingMinutes}', 'null'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_base, '{result,breakdown,workmanship}', '"50"'::jsonb), 'message', 'Invalid quote breakdown'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{input,packagingCost}', '-1'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{input,shippingCost}', '"3000"'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{input,shippingCost}', 'null'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{input,shippingPayer}', '"seller"'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{input,shippingPayer}', '""'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{input,shippingPayer}', '3'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{result,breakdown,packaging}', '"5"'::jsonb), 'message', 'Invalid quote breakdown'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{result,shippingAmount}', '"3000"'::jsonb), 'message', 'Invalid quote financial result'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{result,clientTotal}', '-1'::jsonb), 'message', 'Invalid quote financial result'),
      jsonb_build_object('payload', jsonb_set(ref_ship, '{result,shippingPaidByClient}', '"true"'::jsonb), 'message', 'Invalid quote financial result'),
      -- The filament list itself: shape, the 1..4 bounds, each entry's numeric rules, and the
      -- agreement between its first entry and the single spool it repeats.
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments}', '[]'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments}', '{}'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments}', 'null'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments}',
        '[{"purchasePrice":100,"netWeightGrams":100,"grams":10},{"purchasePrice":1,"netWeightGrams":1,"grams":1},{"purchasePrice":1,"netWeightGrams":1,"grams":1},{"purchasePrice":1,"netWeightGrams":1,"grams":1},{"purchasePrice":1,"netWeightGrams":1,"grams":1}]'::jsonb),
        'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,0,purchasePrice}', '101'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,0,netWeightGrams}', '99'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,0,grams}', '11'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,1,netWeightGrams}', '0'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,1,grams}', '-1'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,1,purchasePrice}', '"200"'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,1}', '{"purchasePrice":200,"netWeightGrams":100}'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{input,filaments,1}', '5'::jsonb), 'message', 'Invalid quote input'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{result,filamentGrams}', '"15"'::jsonb), 'message', 'Invalid quote financial result'),
      jsonb_build_object('payload', jsonb_set(ref_fil, '{result,filamentGrams}', '-1'::jsonb), 'message', 'Invalid quote financial result')
    )) loop
      select coalesce(jsonb_agg(to_jsonb(q) order by q.number), '[]'::jsonb) into before_rows from public.calc3d_quotes q;
      select coalesce(jsonb_agg(to_jsonb(c) order by c.owner_id), '[]'::jsonb) into before_counter from public.calc3d_quote_counters c;
      rejected := false;
      begin
        perform public.calc3d_save_quote(fault);
      exception when others then
        get stacked diagnostics state = returned_sqlstate, message = message_text;
        rejected := true;
        if state <> '23514' or message <> expected_message then
          failures := failures || format('unexpected %s %s (expected 23514 %s); ', state, message, expected_message);
        end if;
      end;
      if not rejected then failures := failures || format('accepted payload expecting %s; ', expected_message); end if;
      if (select coalesce(jsonb_agg(to_jsonb(q) order by q.number), '[]'::jsonb) from public.calc3d_quotes q) <> before_rows or
         (select coalesce(jsonb_agg(to_jsonb(c) order by c.owner_id), '[]'::jsonb) from public.calc3d_quote_counters c) <> before_counter then
        failures := failures || format('public rows/counter changed for %s; ', expected_message);
      end if;
    end loop;
    if failures <> '' then raise exception '%', failures; end if;
  end declare_block;
  -- Explicit zero adjustments are accepted and do not change a valid calculation.
  if (select result->>'finalPrice' from public.calc3d_save_quote(base)) <> '20' then
    raise exception 'existing valid quote changed'; end if;
  -- A reference payload carrying no workmanship keys still validates and keeps its original total.
  if (select coalesce((result->'breakdown'->>'workmanship')::numeric, -1) <> 0 or (result->>'totalCost')::numeric <> 11 or
             (result->'breakdown'->>'allowance')::numeric <> 1 or (result->>'basePrice')::numeric <> 22
        from public.calc3d_save_quote(ref_no_wm)) then
    raise exception 'reference quote without workmanship inputs changed'; end if;
  -- The same pre-shipping payload keeps its total and gains the new keys at their neutral values.
  if (select coalesce((result->'breakdown'->>'packaging')::numeric, -1) <> 0 or (result->>'totalCost')::numeric <> 11 or
             coalesce((result->>'shippingAmount')::numeric, -1) <> 0 or (result->>'shippingPaidByClient')::boolean <> false or
             coalesce((result->>'clientTotal')::numeric, -1) <> 22 or (result->>'finalPrice')::numeric <> 22
        from public.calc3d_save_quote(ref_no_wm)) then
    raise exception 'reference quote without shipping inputs changed'; end if;
  -- Workmanship is derived server-side and stays outside the allowance base.
  if (select coalesce((result->'breakdown'->>'workmanship')::numeric, -1) <> 50 or (result->>'totalCost')::numeric <> 61 or
             (result->'breakdown'->>'allowance')::numeric <> 1 or (result->>'basePrice')::numeric <> 122
        from public.calc3d_save_quote(ref_base)) then
    raise exception 'server-side workmanship not derived'; end if;
  -- Packaging is a cost the multiplier reaches; shipping is derived server-side, never charged a margin.
  if (select (result->'breakdown'->>'packaging')::numeric <> 5 or (result->>'totalCost')::numeric <> 66 or
             (result->'breakdown'->>'allowance')::numeric <> 1 or (result->>'basePrice')::numeric <> 132 or
             (result->>'finalPrice')::numeric <> 132 or (result->>'commercialProfit')::numeric <> 66 or
             (result->>'shippingAmount')::numeric <> 3000 or (result->>'shippingPaidByClient')::boolean <> true or
             (result->>'clientTotal')::numeric <> 3132
        from public.calc3d_save_quote(ref_ship)) then
    raise exception 'server-side shipping not derived'; end if;
  -- With `reference` the shipping amount is reported and reaches no total at all.
  if (select (result->>'shippingAmount')::numeric <> 3000 or (result->>'shippingPaidByClient')::boolean <> false or
             (result->>'clientTotal')::numeric <> 132 or (result->>'totalCost')::numeric <> 66
        from public.calc3d_save_quote(jsonb_set(ref_ship, '{input,shippingPayer}', '"reference"'::jsonb))) then
    raise exception 'reference-only shipping reached a total'; end if;
  -- The same pre-filament payload keeps its total and gains the derived weight of its single spool.
  if (select (result->>'totalCost')::numeric <> 11 or coalesce((result->>'filamentGrams')::numeric, -1) <> 10 or
             (result->'breakdown'->>'material')::numeric <> 10 or (result->>'basePrice')::numeric <> 22
        from public.calc3d_save_quote(ref_no_wm)) then
    raise exception 'reference quote without a filament list changed'; end if;
  -- The list is summed server-side, each entry at its own price per gram; the allowance follows the whole material.
  if (select (result->'breakdown'->>'material')::numeric <> 20 or (result->>'filamentGrams')::numeric <> 15 or
             (result->'breakdown'->>'allowance')::numeric <> 2 or (result->>'totalCost')::numeric <> 77 or
             (result->>'basePrice')::numeric <> 154 or (result->>'finalPrice')::numeric <> 154 or
             (result->>'commercialProfit')::numeric <> 77 or (result->>'clientTotal')::numeric <> 3154
        from public.calc3d_save_quote(ref_fil)) then
    raise exception 'server-side filament sum not derived'; end if;
  -- Four filaments is the ceiling the server itself enforces, and it is accepted.
  if (select (result->'breakdown'->>'material')::numeric <> 23 or (result->>'filamentGrams')::numeric <> 18
        from public.calc3d_save_quote(jsonb_set(ref_fil, '{input,filaments}',
          '[{"purchasePrice":100,"netWeightGrams":100,"grams":10},{"purchasePrice":200,"netWeightGrams":100,"grams":5},{"purchasePrice":100,"netWeightGrams":100,"grams":2},{"purchasePrice":100,"netWeightGrams":100,"grams":1}]'::jsonb))) then
    raise exception 'four filaments rejected'; end if;
  -- Legacy gains no filament input: the key is ignored and no weight is reported.
  if (select (result->>'finalPrice')::numeric <> 20 or result ? 'filamentGrams' or
             (result->'breakdown'->>'material')::numeric <> 10
        from public.calc3d_save_quote(jsonb_set(base, '{input}', base->'input' ||
          '{"filaments":[{"purchasePrice":1,"netWeightGrams":1,"grams":9999}]}'::jsonb))) then
    raise exception 'legacy quote gained a filament list'; end if;
  -- Legacy gains no shipping input: the keys are ignored exactly as before the migration.
  if (select (result->>'finalPrice')::numeric <> 20 or result ? 'shippingAmount' or result ? 'clientTotal' or
             result->'breakdown' ? 'packaging'
        from public.calc3d_save_quote(jsonb_set(base, '{input}', base->'input' ||
          '{"packagingCost":500,"shippingCost":3000,"shippingPayer":"client"}'::jsonb))) then
    raise exception 'legacy quote gained shipping'; end if;
end $$;
set role anon;
do $$ begin
  if has_function_privilege('anon', 'public.calc3d_save_quote(jsonb)', 'execute') or
     has_function_privilege('anon', 'public.calc3d_save_quote_core(jsonb)', 'execute') then
    raise exception 'anonymous quote access'; end if;
end $$;
