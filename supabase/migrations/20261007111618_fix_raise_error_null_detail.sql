-- raise_error(code) without a detail failed with "RAISE statement option cannot be null"
-- because detail defaulted to null. Raise without a detail option in that case.
create or replace function private.raise_error(code text, detail text default null)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if detail is null then
    raise exception using errcode = 'P0001', message = code;
  end if;
  raise exception using errcode = 'P0001', message = code, detail = detail;
end;
$$;
