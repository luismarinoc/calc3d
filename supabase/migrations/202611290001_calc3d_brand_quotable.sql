-- Additive: a brand gains the administrator's quoting decision as its own state. Defaulting to
-- true and not null, every existing brand keeps meaning exactly what it meant before; no catalogue,
-- profile or saved quotation row is rewritten and no name or alias is touched.
-- This is NOT the brand archive: archived_at hides a brand from the maintenance selector and
-- deliberately keeps its spools quotable, while quotable withdraws its spools from the calculator
-- and leaves the brand visible for maintenance. The two states are read together as
-- "where quotable and archived_at is null" and neither one implies the other.
begin;
alter table public.calc3d_brands add column quotable boolean not null default true;

-- Admission matches the catalogue writes restricted in 202611040001: administrators only, with the
-- same code and message. The decision is reversible at any time, so the state is written on every
-- call and only the revision is a precondition, as calc3d_save_brand does. Brand identity stays
-- owner-scoped, exactly as calc3d_archive_brand keeps it.
create function public.calc3d_set_brand_quotable(brand_id uuid, quotable boolean,
  expected_revision bigint) returns public.calc3d_brands
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); r public.calc3d_brands;
begin
  if uid is null or not coalesce((public.calc3d_access_status()->>'allowed')::boolean, false) or
     public.calc3d_access_status()->>'role' is distinct from 'admin' then
    raise exception 'Calc3D admin required' using errcode = '28000'; end if;
  if brand_id is null or calc3d_set_brand_quotable.quotable is null or expected_revision is null or
     expected_revision <= 0 or expected_revision >= 9007199254740991 then
    raise exception 'Invalid brand quotable state' using errcode = '23514'; end if;
  update public.calc3d_brands set quotable = calc3d_set_brand_quotable.quotable,
    revision = revision + 1, updated_at = now()
    where id = brand_id and owner_id = uid and revision = expected_revision
    returning * into r;
  if not found then raise exception 'Brand revision conflict' using errcode = '40001'; end if;
  return r;
end $$;
revoke all on function public.calc3d_set_brand_quotable(uuid,boolean,bigint) from public, anon, authenticated;
grant execute on function public.calc3d_set_brand_quotable(uuid,boolean,bigint) to authenticated;
commit;
