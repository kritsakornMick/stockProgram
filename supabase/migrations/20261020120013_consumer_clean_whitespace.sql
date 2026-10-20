-- Whitespace-only contacts are empty; nonempty contacts containing no digits are invalid.
-- Normalize whitespace before stripping titles, matching JavaScript trim/collapse semantics.
create or replace function private.consumer_clean(p_name text,p_phone text,p_email text) returns jsonb
language plpgsql immutable set search_path='' as $$
declare n text; p text; e text; issues text[]:='{}';
begin
 n:=nullif(btrim(regexp_replace(btrim(regexp_replace(coalesce(p_name,''),'\s+',' ','g')),
  '^(นางสาว|น\.ส\.?|นาย|นาง|คุณ|ด\.ช\.?|ด\.ญ\.?|Mrs\.?|Miss\.?|Mr\.?|Ms\.?)\s*','','i')),'');
 if n is null then issues:=array_append(issues,'name_missing');
 elsif char_length(n)>200 then issues:=array_append(issues,'name_too_long'); end if;
 p:=nullif(regexp_replace(coalesce(p_phone,''),'[^0-9]','','g'),'');
 if p like '66%' then p:='0'||substr(p,3); end if;
 if p_phone ~ '\S' and (p is null or p !~ '^(0[689][0-9]{8}|0[2-7][0-9]{7})$') then p:=null; issues:=array_append(issues,'phone_invalid'); end if;
 e:=nullif(lower(regexp_replace(coalesce(p_email,''),'^\s+|\s+$','','g')),'');
 if e is not null and e !~ '^[^@[:space:]]+@[^@[:space:].]+(\.[^@[:space:].]+)+$' then e:=null; issues:=array_append(issues,'email_invalid'); end if;
 return jsonb_build_object('name',n,'phone',p,'email',e,'issues',to_jsonb(issues),
  'valid',n is not null and char_length(n)<=200 and (p is not null or e is not null));
end $$;
