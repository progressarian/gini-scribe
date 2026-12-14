BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS giniflow_visit_consults (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id         UUID NOT NULL REFERENCES giniflow_visits(id) ON DELETE CASCADE,
  side             TEXT NOT NULL CHECK (side IN ('chief', 'sd')),
  doctor_id        INT NOT NULL REFERENCES doctors(id),
  appointment_id   INT REFERENCES appointments(id) ON DELETE SET NULL,
  status           TEXT NOT NULL DEFAULT 'waiting'
                   CHECK (status IN ('waiting', 'in_room', 'done')),
  started_at       TIMESTAMPTZ,
  finalized_at     TIMESTAMPTZ,
  finalized_by     INT REFERENCES doctors(id),
  finalized_source TEXT CHECK (finalized_source IN ('scribe', 'healthray')),
  consultation_id  INT REFERENCES consultations(id) ON DELETE SET NULL,
  rx_order_manual  BOOLEAN NOT NULL DEFAULT FALSE,
  starting_medicines JSONB,
  editing_by       INT REFERENCES doctors(id),
  editing_since    TIMESTAMPTZ,
  amended_at       TIMESTAMPTZ,
  amended_by       INT REFERENCES doctors(id),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (id, visit_id),
  UNIQUE (visit_id, side),
  UNIQUE (visit_id, doctor_id),
  CHECK (status <> 'done' OR (finalized_at IS NOT NULL AND finalized_source IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS giniflow_visit_consults_one_room
  ON giniflow_visit_consults (visit_id) WHERE status = 'in_room';
CREATE UNIQUE INDEX IF NOT EXISTS giniflow_visit_consults_appointment
  ON giniflow_visit_consults (appointment_id) WHERE appointment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS giniflow_visit_consults_doctor
  ON giniflow_visit_consults (doctor_id, status);

CREATE TABLE IF NOT EXISTS giniflow_consult_rx_items (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id             UUID NOT NULL REFERENCES giniflow_visits(id) ON DELETE CASCADE,
  consult_id           UUID NOT NULL,
  source_medication_id INT REFERENCES medications(id) ON DELETE SET NULL,
  medicine_name        TEXT NOT NULL,
  pharmacy_match       TEXT,
  composition          TEXT,
  dose                 TEXT,
  previous_dose        TEXT,
  frequency            TEXT,
  timing               TEXT,
  timing_category      TEXT,
  timing_categories    TEXT[],
  time_of_day          TIME,
  times_of_day         TEXT[],
  route                TEXT,
  form                 TEXT,
  duration             TEXT,
  reason               TEXT,
  patient_instruction  TEXT,
  change_type          TEXT NOT NULL
                       CHECK (change_type IN ('continued', 'changed', 'new', 'stopped', 'paused')),
  stop_reason          TEXT,
  hold_until           TEXT,
  hold_reason          TEXT,
  resume_on            DATE,
  drug_class           TEXT,
  sort_order           INT NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (consult_id, visit_id) REFERENCES giniflow_visit_consults (id, visit_id)
);

CREATE INDEX IF NOT EXISTS giniflow_consult_rx_items_consult
  ON giniflow_consult_rx_items (consult_id, sort_order);
CREATE INDEX IF NOT EXISTS giniflow_consult_rx_items_visit
  ON giniflow_consult_rx_items (visit_id);
CREATE UNIQUE INDEX IF NOT EXISTS giniflow_consult_rx_items_one_medicine
  ON giniflow_consult_rx_items (consult_id, UPPER(COALESCE(pharmacy_match, medicine_name)));

ALTER TABLE giniflow_visit_consults ENABLE ROW LEVEL SECURITY;
ALTER TABLE giniflow_consult_rx_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE giniflow_rx_items ADD COLUMN IF NOT EXISTS consult_id UUID;
ALTER TABLE giniflow_care_plans ADD COLUMN IF NOT EXISTS consult_id UUID;
ALTER TABLE giniflow_sd_notes ADD COLUMN IF NOT EXISTS consult_id UUID;
ALTER TABLE giniflow_plan_suggestions ADD COLUMN IF NOT EXISTS consult_id UUID;
ALTER TABLE giniflow_rx_proposals ADD COLUMN IF NOT EXISTS consult_id UUID;
ALTER TABLE giniflow_interaction_acks ADD COLUMN IF NOT EXISTS consult_id UUID;

DO $$
DECLARE
  target TEXT;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'giniflow_rx_items', 'giniflow_care_plans', 'giniflow_sd_notes',
    'giniflow_plan_suggestions', 'giniflow_rx_proposals', 'giniflow_interaction_acks'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = target || '_consult_fkey' AND conrelid = target::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (consult_id, visit_id)
           REFERENCES giniflow_visit_consults (id, visit_id)',
        target, target || '_consult_fkey');
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS giniflow_rx_items_consult
  ON giniflow_rx_items (consult_id, sort_order) WHERE consult_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS giniflow_care_plans_one_per_consult
  ON giniflow_care_plans (visit_id, consult_id) NULLS NOT DISTINCT;
CREATE UNIQUE INDEX IF NOT EXISTS giniflow_sd_notes_one_per_consult
  ON giniflow_sd_notes (visit_id, consult_id) NULLS NOT DISTINCT;
CREATE UNIQUE INDEX IF NOT EXISTS giniflow_interaction_acks_one_per_consult
  ON giniflow_interaction_acks (visit_id, consult_id, rule_key) NULLS NOT DISTINCT;
CREATE UNIQUE INDEX IF NOT EXISTS giniflow_plan_suggestions_one_open_per_consult
  ON giniflow_plan_suggestions (visit_id, consult_id, field) NULLS NOT DISTINCT
  WHERE status = 'proposed';

COMMIT;
