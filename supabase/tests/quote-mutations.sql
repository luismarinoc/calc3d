-- Run only in an isolated disposable PostgreSQL after every Calc3D migration, including
-- 202612030001_calc3d_quote_mutations.sql. The fixture owner is tests/supabase-quote-integrity.test.mjs,
-- which creates the Auth doubles and invites 'member@example.com' before calling this file.
-- Pre-existing quotations are tolerated: every expectation here is relative to the state it reads.
\set ON_ERROR_STOP on
create function pg_temp.check(ok boolean, message text) returns void language plpgsql as $$
begin if not coalesce(ok, false) then raise exception 'quote mutation fixture: %', message; end if; end $$;

-- Every rejection must leave the readable quotations and the owner counters byte-identical.
create function pg_temp.snapshot() returns jsonb language sql as $$
  select pg_catalog.jsonb_build_object(
    'quotes', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(q) order by q.number), '[]'::jsonb)
      from public.calc3d_quotes q),
    'counters', (select coalesce(pg_catalog.jsonb_agg(pg_catalog.to_jsonb(c) order by c.owner_id), '[]'::jsonb)
      from public.calc3d_quote_counters c))
$$;
create function pg_temp.denied(statement text, state text, message text) returns void
language plpgsql as $$
declare actual text; before_state jsonb;
begin
  before_state := pg_temp.snapshot();
  begin execute statement;
    raise exception 'quote mutation fixture: unexpectedly accepted %', message;
  exception when others then
    get stacked diagnostics actual = returned_sqlstate;
    if actual <> state then
      raise exception 'quote mutation fixture: % expected %, got %', message, state, actual; end if;
  end;
  perform pg_temp.check(before_state = pg_temp.snapshot(), message || ' changed stored quotations or counters');
end $$;

-- The owner's own quotation: identity and folio are kept, every amount is re-derived.
set role authenticated;
set request.jwt.claim.sub = 'ab174a71-71c7-4cd7-8a4f-60ebd5f99fd6';
do $$
declare base jsonb := '{"title":"Pieza","spoolId":"s1","client":{"name":"Ana","phone":"","email":""},
  "form":{"purpose":"sale"},"input":{"purpose":"sale","spool":{"purchasePrice":100,"netWeightGrams":100},
  "grams":10,"hours":0,"minutes":0,"watts":0,"electricityPricePerKwh":0,"markupPercent":100},
  "result":{"breakdown":{"material":10,"electricity":0,"depreciation":0,"maintenance":0,"labor":0,"extras":0},
  "totalCost":10,"internalCost":0,"basePrice":20,"discountAmount":0,"surchargeAmount":0,
  "finalPrice":20,"commercialProfit":10}}'::jsonb;
declare edited jsonb; stored public.calc3d_quotes; saved public.calc3d_quotes; updated public.calc3d_quotes;
declare counter_before bigint; folio text;
begin
  saved := public.calc3d_save_quote(base);
  perform pg_temp.check(saved.revision = 1, 'a new quotation does not start at revision 1');
  perform pg_temp.check(saved.updated_at is null, 'a never-modified quotation carries an updated_at');
  select next_number into counter_before from public.calc3d_quote_counters where owner_id = saved.owner_id;
  -- The edited payload keeps its now stale result on purpose: the server must re-derive, never trust it.
  -- It also carries a forged folio, which the RPC has no column to honour.
  edited := jsonb_set(jsonb_set(base, '{input,grams}', '20'), '{title}', '"Pieza editada"')
    || '{"number":"COT-999999"}'::jsonb;
  updated := public.calc3d_update_quote(saved.id, edited, 1);
  perform pg_temp.check(updated.id = saved.id, 'the update changed the identifier');
  perform pg_temp.check(updated.number = saved.number, 'the update changed the folio');
  perform pg_temp.check(updated.saved_at = saved.saved_at, 'the update moved the issue date');
  perform pg_temp.check(updated.title = 'Pieza editada', 'the update did not store the new title');
  perform pg_temp.check(updated.revision = 2, 'the update did not advance the revision');
  perform pg_temp.check(updated.updated_at is not null and updated.updated_at >= updated.saved_at,
    'the update did not record a plausible modification time');
  perform pg_temp.check(updated.result->>'totalCost' = '20' and updated.result->>'basePrice' = '40' and
    updated.result->>'finalPrice' = '40' and updated.result->>'commercialProfit' = '20' and
    updated.result->'breakdown'->>'material' = '20',
    'the update did not re-derive every amount from the new input');
  perform pg_temp.check((select count(*) from public.calc3d_quotes q where q.id = saved.id and
    q.number = saved.number and q.saved_at = saved.saved_at and q.result = updated.result and
    q.revision = 2 and q.updated_at = updated.updated_at) = 1, 'the stored row does not match the update');
  perform pg_temp.check((select next_number from public.calc3d_quote_counters
    where owner_id = saved.owner_id) = counter_before, 'the update advanced the folio counter');

  -- Optimistic revision: the second tab's stale write loses instead of silently overwriting.
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, 1)', saved.id, edited),
    '40001', 'stale revision update');
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, 3)', saved.id, edited),
    '40001', 'future revision update');
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, 0)', saved.id, edited),
    '23514', 'zero revision update');
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, 2)',
    '00000000-0000-4000-8000-000000000000', edited), '40001', 'unknown quotation update');
  -- An invalid payload is rejected whole, exactly as on insert.
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, ''{}''::jsonb, 2)', saved.id),
    '23514', 'empty payload update');
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, 2)', saved.id,
    jsonb_set(edited, '{input,grams}', '"not a number"')), '23514', 'non numeric input update');
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, 2)', saved.id,
    jsonb_set(edited, '{client,email}', '"not an address"')), '23514', 'invalid client update');
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, 2)', saved.id,
    jsonb_set(edited, '{title}', '""')), '23514', 'empty title update');
  select * into stored from public.calc3d_quotes q where q.id = saved.id;
  perform pg_temp.check(stored.title = 'Pieza editada' and stored.revision = 2 and
    stored.updated_at = updated.updated_at and stored.result = updated.result,
    'a rejected update changed the stored quotation');

  -- Direct table writes stay closed: the RPCs are the only door.
  perform pg_temp.denied('update public.calc3d_quotes set title = ''forged''', '42501', 'direct update');
  perform pg_temp.denied('update public.calc3d_quotes set result = ''{}''::jsonb', '42501', 'direct result update');
  perform pg_temp.denied('delete from public.calc3d_quotes', '42501', 'direct delete');
  perform pg_temp.denied('update public.calc3d_quote_counters set next_number = 1', '42501', 'direct counter update');
  perform pg_temp.check(not has_table_privilege('authenticated', 'public.calc3d_quotes', 'update') and
    not has_table_privilege('authenticated', 'public.calc3d_quotes', 'delete') and
    not has_table_privilege('authenticated', 'public.calc3d_quotes', 'insert') and
    has_table_privilege('authenticated', 'public.calc3d_quotes', 'select'),
    'the table gained a direct write privilege');
  perform pg_temp.check(not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'calc3d_quotes' and cmd <> 'SELECT'), 'the table gained a non-select policy');
  folio := saved.number;
  perform set_config('calc3d.fixture_quote', saved.id::text, false);
  perform set_config('calc3d.fixture_folio', folio, false);
end $$;

-- A second owner reaches neither the update nor the deletion of the first owner's quotation.
set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
do $$
declare foreign_id uuid := current_setting('calc3d.fixture_quote')::uuid;
declare base jsonb := '{"title":"De miembro","spoolId":"s1","client":{"name":"","phone":"","email":""},
  "form":{"purpose":"sale"},"input":{"purpose":"sale","spool":{"purchasePrice":100,"netWeightGrams":100},
  "grams":10,"hours":0,"minutes":0,"watts":0,"electricityPricePerKwh":0,"markupPercent":100},
  "result":{"breakdown":{"material":10,"electricity":0,"depreciation":0,"maintenance":0,"labor":0,"extras":0},
  "totalCost":10,"internalCost":0,"basePrice":20,"discountAmount":0,"surchargeAmount":0,
  "finalPrice":20,"commercialProfit":10}}'::jsonb;
declare own public.calc3d_quotes;
begin
  own := public.calc3d_save_quote(base);
  perform pg_temp.check((select count(*) from public.calc3d_quotes q where q.id = foreign_id) = 0,
    'RLS leaked the other owner quotation');
  for revision in 1..3 loop
    perform pg_temp.denied(format('select public.calc3d_update_quote(%L, %L::jsonb, %s)',
      foreign_id, base, revision), '40001', 'cross-owner update at revision ' || revision);
    perform pg_temp.denied(format('select public.calc3d_delete_quote(%L, %s)', foreign_id, revision),
      '40001', 'cross-owner delete at revision ' || revision);
  end loop;
  perform pg_temp.denied('update public.calc3d_quotes set title = ''forged''', '42501', 'member direct update');
  perform pg_temp.denied('delete from public.calc3d_quotes', '42501', 'member direct delete');
  perform pg_temp.check(own.revision = 1 and own.updated_at is null, 'the member quotation shape changed');
end $$;

-- A caller outside the membership reaches neither operation.
set request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
do $$ declare foreign_id uuid := current_setting('calc3d.fixture_quote')::uuid;
begin
  perform pg_temp.denied(format('select public.calc3d_update_quote(%L, ''{}''::jsonb, 2)', foreign_id),
    '28000', 'unauthorized update');
  perform pg_temp.denied(format('select public.calc3d_delete_quote(%L, 2)', foreign_id),
    '28000', 'unauthorized delete');
end $$;

set role anon;
do $$ begin
  perform pg_temp.check(not has_function_privilege('anon', 'public.calc3d_update_quote(uuid,jsonb,bigint)', 'execute') and
    not has_function_privilege('anon', 'public.calc3d_delete_quote(uuid,bigint)', 'execute'),
    'anonymous mutation granted');
end $$;

-- The owner's quotation survived every foreign attempt and is then really deleted.
set role authenticated;
set request.jwt.claim.sub = 'ab174a71-71c7-4cd7-8a4f-60ebd5f99fd6';
do $$
declare target uuid := current_setting('calc3d.fixture_quote')::uuid;
declare folio text := current_setting('calc3d.fixture_folio');
declare stored public.calc3d_quotes; removed public.calc3d_quotes; counter_before bigint; later public.calc3d_quotes;
declare base jsonb := '{"title":"Siguiente","spoolId":"s1","client":{"name":"","phone":"","email":""},
  "form":{"purpose":"sale"},"input":{"purpose":"sale","spool":{"purchasePrice":100,"netWeightGrams":100},
  "grams":10,"hours":0,"minutes":0,"watts":0,"electricityPricePerKwh":0,"markupPercent":100},
  "result":{"breakdown":{"material":10,"electricity":0,"depreciation":0,"maintenance":0,"labor":0,"extras":0},
  "totalCost":10,"internalCost":0,"basePrice":20,"discountAmount":0,"surchargeAmount":0,
  "finalPrice":20,"commercialProfit":10}}'::jsonb;
begin
  select * into stored from public.calc3d_quotes q where q.id = target;
  perform pg_temp.check(stored.title = 'Pieza editada' and stored.revision = 2,
    'a foreign caller changed the owner quotation');
  select next_number into counter_before from public.calc3d_quote_counters where owner_id = stored.owner_id;
  perform pg_temp.denied(format('select public.calc3d_delete_quote(%L, 1)', target), '40001', 'stale revision delete');
  removed := public.calc3d_delete_quote(target, 2);
  perform pg_temp.check(removed.number = folio and removed.id = target, 'the deletion returned another row');
  perform pg_temp.check((select count(*) from public.calc3d_quotes q where q.id = target) = 0,
    'the deletion did not remove the row');
  perform pg_temp.check((select next_number from public.calc3d_quote_counters
    where owner_id = stored.owner_id) = counter_before, 'the deletion rolled the folio counter back');
  -- The folio stays consumed: the next quotation never reuses the deleted number.
  later := public.calc3d_save_quote(base);
  perform pg_temp.check(later.number <> folio, 'a deleted folio was reused');
  perform pg_temp.denied(format('select public.calc3d_delete_quote(%L, 2)', target), '40001', 'repeated delete');
  -- The audit entry outlives the row it describes and names the folio and the time.
  perform pg_temp.check((select count(*) from public.calc3d_list_audit_events()
    where action = 'quote.deleted' and target_id = folio and occurred_at is not null
      and outcome = 'committed' and actor_id = stored.owner_id) = 1, 'the deletion was not audited by folio');
  perform pg_temp.check(not exists (select 1 from public.calc3d_list_audit_events()
    where action = 'quote.deleted' and (target_id ~ '(Ana|Pieza)' or ip_address is not null)),
    'the deletion event carried business data');
end $$;
reset role;
