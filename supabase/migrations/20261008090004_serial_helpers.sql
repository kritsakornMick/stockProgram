-- Phase 2 / A3b: internal helpers for serial-tracked products. The stock RPCs of the next
-- migrations call them. Invariant: for every serial product, the number of serials with
-- status 'in_stock' per (product, location, lot) equals stock_levels.on_hand.

-- Trims and validates a list of serial numbers (1-100 characters each, at most 1000, no
-- duplicates inside the list).
create function private.clean_serials(p_serials text[])
returns text[]
language plpgsql
set search_path = ''
as $$
declare
  v_clean text[];
  v_dupes text;
begin
  select coalesce(array_agg(btrim(e.s) order by e.ord), '{}')
    into v_clean
    from unnest(p_serials) with ordinality as e(s, ord);

  if cardinality(v_clean) > 1000 then
    perform private.raise_error('VALIDATION_FAILED', 'at most 1000 serial numbers per call');
  end if;
  if exists (select 1 from unnest(v_clean) as c(s) where c.s is null or char_length(c.s) not between 1 and 100) then
    perform private.raise_error('VALIDATION_FAILED', 'a serial number is empty or longer than 100 characters');
  end if;

  select string_agg(d.s, ', ' order by d.s) into v_dupes
    from (
      select c.s from unnest(v_clean) as c(s) group by c.s having count(*) > 1 order by c.s limit 20
    ) d;
  if v_dupes is not null then
    perform private.raise_error('SERIAL_DUPLICATE_IN_REQUEST', v_dupes);
  end if;
  return v_clean;
end;
$$;

-- A serial product must come with serial numbers (or ask for generated ones, receiving only);
-- any other product must not.
create function private.check_serial_mode(
  p_track_serial boolean,
  p_sku text,
  p_serials text[],
  p_generate boolean default false
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_given boolean := p_serials is not null and cardinality(p_serials) > 0;
begin
  if p_track_serial then
    if not v_given and not coalesce(p_generate, false) then
      perform private.raise_error('SERIAL_REQUIRED', p_sku);
    end if;
  elsif v_given or coalesce(p_generate, false) then
    perform private.raise_error('SERIAL_NOT_ALLOWED', p_sku);
  end if;
end;
$$;

-- Creates the serials of a receipt: either the manufacturer numbers given, or generated S-XXXXXXXX
-- codes. Returns the serial numbers.
create function private.serials_receive(
  p_product_id uuid,
  p_lot_id uuid,
  p_location_id uuid,
  p_qty integer,
  p_serials text[],
  p_generate boolean,
  p_movement_id bigint
)
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_list text[];
  v_existing text;
  v_code text;
  v_id uuid;
  v_i integer;
begin
  if coalesce(p_generate, false) and p_serials is not null and cardinality(p_serials) > 0 then
    perform private.raise_error('VALIDATION_FAILED', 'serial numbers and generate_serials cannot be combined');
  end if;

  if coalesce(p_generate, false) then
    if p_qty > 1000 then
      perform private.raise_error('VALIDATION_FAILED', 'at most 1000 serial numbers per call');
    end if;
    v_list := '{}';
    for v_i in 1..p_qty loop
      v_id := null;
      while v_id is null loop
        v_code := private.gen_code('S');
        insert into public.serials (product_id, serial_no, source, lot_id, location_id, status)
        values (p_product_id, v_code, 'generated', p_lot_id, p_location_id, 'in_stock')
        on conflict do nothing
        returning id into v_id;
      end loop;
      insert into public.serial_events (serial_id, event, to_location_id, movement_id, actor_id)
      values (v_id, 'received', p_location_id, p_movement_id, v_actor);
      v_list := v_list || v_code;
    end loop;
    return v_list;
  end if;

  v_list := private.clean_serials(p_serials);
  if cardinality(v_list) <> p_qty then
    perform private.raise_error(
      'SERIAL_COUNT_MISMATCH',
      format('quantity %s but %s serial numbers', p_qty, cardinality(v_list))
    );
  end if;

  select string_agg(x.serial_no, ', ' order by x.serial_no) into v_existing
    from (
      select s.serial_no from public.serials s
       where s.product_id = p_product_id and s.serial_no = any (v_list)
       order by s.serial_no limit 20
    ) x;
  if v_existing is not null then
    perform private.raise_error('SERIAL_EXISTS', v_existing);
  end if;

  insert into public.serials (product_id, serial_no, source, lot_id, location_id, status)
  select p_product_id, e.s, 'manufacturer', p_lot_id, p_location_id, 'in_stock'
    from unnest(v_list) as e(s);

  insert into public.serial_events (serial_id, event, to_location_id, movement_id, actor_id)
  select s.id, 'received', p_location_id, p_movement_id, v_actor
    from public.serials s
   where s.product_id = p_product_id and s.serial_no = any (v_list);

  return v_list;
end;
$$;

-- Locks the given serials and returns them when every one is in stock (at p_location_id and in
-- p_lot_id when those are given). Otherwise raises SERIAL_NOT_AT_LOCATION with the offending
-- serial numbers (unknown ones included).
create function private.serials_require_in_stock(
  p_product_id uuid,
  p_serials text[],
  p_location_id uuid default null,
  p_lot_id uuid default null,
  p_check_lot boolean default false
)
returns setof public.serials
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_list text[] := private.clean_serials(p_serials);
  v_bad text;
begin
  perform 1 from public.serials s
   where s.product_id = p_product_id and s.serial_no = any (v_list)
   order by s.id
     for update;

  select string_agg(b.s, ', ' order by b.s) into v_bad
    from (
      select e.s
        from unnest(v_list) as e(s)
       where not exists (
         select 1 from public.serials s
          where s.product_id = p_product_id
            and s.serial_no = e.s
            and s.status = 'in_stock'
            and (p_location_id is null or s.location_id = p_location_id)
            and (not p_check_lot or s.lot_id is not distinct from p_lot_id)
       )
       order by e.s limit 20
    ) b;
  if v_bad is not null then
    perform private.raise_error('SERIAL_NOT_AT_LOCATION', v_bad);
  end if;

  return query
    select s.* from public.serials s
     where s.product_id = p_product_id and s.serial_no = any (v_list)
     order by s.id;
end;
$$;

revoke all on function private.clean_serials(text[]) from public, anon, authenticated;
revoke all on function private.check_serial_mode(boolean, text, text[], boolean) from public, anon, authenticated;
revoke all on function private.serials_receive(uuid, uuid, uuid, integer, text[], boolean, bigint) from public, anon, authenticated;
revoke all on function private.serials_require_in_stock(uuid, text[], uuid, uuid, boolean) from public, anon, authenticated;
