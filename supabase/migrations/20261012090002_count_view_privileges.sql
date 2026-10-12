-- Phase 5 / A: the line view of stock counts must not be readable by anon. A new view in the
-- public schema gets every privilege for anon by default; only signed-in users may read it.

revoke all on table public.v_stock_count_lines from anon, authenticated;
grant select on public.v_stock_count_lines to authenticated;
