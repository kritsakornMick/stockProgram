-- qr_code is filled by a before-insert trigger (private.fill_qr_code) when the insert omits it.
-- A column default that evaluates to null (nullif(true, true) style, same trick as products.track_*)
-- keeps the generated TypeScript insert types optional without changing behaviour: the trigger
-- still replaces the null before the NOT NULL check runs.
alter table public.products alter column qr_code set default nullif('P', 'P');
alter table public.locations alter column qr_code set default nullif('L', 'L');
