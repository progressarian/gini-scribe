CREATE TABLE IF NOT EXISTS rx_parameter_patient_order (
  patient_id integer PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  keys jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_by text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
