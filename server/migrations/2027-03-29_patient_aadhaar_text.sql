BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.patients ALTER COLUMN aadhaar TYPE TEXT;
COMMIT;
