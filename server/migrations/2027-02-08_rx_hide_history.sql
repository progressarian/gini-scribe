SET LOCAL lock_timeout = '5s';

ALTER TABLE doctors ADD COLUMN IF NOT EXISTS rx_hide_history BOOLEAN NOT NULL DEFAULT false;

UPDATE doctors
   SET rx_hide_history = true
 WHERE regexp_replace(regexp_replace(lower(btrim(COALESCE(name, ''))), '^dr\.?\s*', ''), '[^a-z]', '', 'g')
       IN ('rahulkatyal', 'rahulkatya');
