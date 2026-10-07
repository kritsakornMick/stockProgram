-- Performance advisor (lint 0006, multiple permissive policies): two SELECT policies on one
-- table are both evaluated for every row. Merge each staff + customer pair into one policy
-- with the same meaning (matrix A5 is unchanged).

drop policy customers_select_staff on public.customers;
drop policy customers_select_own on public.customers;
create policy customers_select on public.customers
  for select to authenticated
  using ((select private.is_staff()) or id = (select private.current_customer_id()));

drop policy profiles_select_staff on public.profiles;
drop policy profiles_select_own on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (
    (select private.is_staff())
    or (id = (select auth.uid()) and (select private.current_app_role()) is not null)
  );

drop policy warehouses_select_staff on public.warehouses;
drop policy warehouses_select_customer on public.warehouses;
create policy warehouses_select on public.warehouses
  for select to authenticated
  using (
    (select private.is_staff())
    or (is_active and (select private.current_customer_id()) is not null)
  );

drop policy products_select_staff on public.products;
drop policy products_select_customer on public.products;
create policy products_select on public.products
  for select to authenticated
  using ((select private.is_staff()) or customer_id = (select private.current_customer_id()));

drop policy lots_select_staff on public.lots;
drop policy lots_select_customer on public.lots;
create policy lots_select on public.lots
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.products p
       where p.id = lots.product_id
         and p.customer_id = (select private.current_customer_id())
    )
  );

drop policy product_uoms_select_staff on public.product_uoms;
drop policy product_uoms_select_customer on public.product_uoms;
create policy product_uoms_select on public.product_uoms
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.products p
       where p.id = product_uoms.product_id
         and p.customer_id = (select private.current_customer_id())
    )
  );

drop policy serials_select_staff on public.serials;
drop policy serials_select_customer on public.serials;
create policy serials_select on public.serials
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1 from public.products p
       where p.id = serials.product_id
         and p.customer_id = (select private.current_customer_id())
    )
  );

drop policy serial_events_select_staff on public.serial_events;
drop policy serial_events_select_customer on public.serial_events;
create policy serial_events_select on public.serial_events
  for select to authenticated
  using (
    (select private.is_staff())
    or exists (
      select 1
        from public.serials s
        join public.products p on p.id = s.product_id
       where s.id = serial_events.serial_id
         and p.customer_id = (select private.current_customer_id())
    )
  );
