CREATE TABLE IF NOT EXISTS visit_symptoms (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  symptom_id TEXT NOT NULL,
  label TEXT NOT NULL,
  since_date DATE,
  severity TEXT DEFAULT 'Mild',
  related_to TEXT,
  status TEXT DEFAULT 'Active',
  appointment_id INTEGER,
  is_active BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(patient_id, symptom_id)
);

CREATE TABLE IF NOT EXISTS referrals (
  id SERIAL PRIMARY KEY, patient_id INTEGER NOT NULL,
  doctor_name TEXT, speciality TEXT, reason TEXT,
  appointment_id INTEGER,
  status TEXT DEFAULT 'pending', created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patient_medications_genie (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  genie_id TEXT UNIQUE,
  name TEXT,
  dose TEXT,
  frequency TEXT,
  timing TEXT,
  instructions TEXT,
  is_active BOOLEAN DEFAULT TRUE,
  for_conditions TEXT[],
  source TEXT DEFAULT 'genie',
  synced_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS patient_conditions_genie (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  genie_id TEXT UNIQUE,
  name TEXT,
  status TEXT,
  diagnosed_date DATE,
  notes TEXT,
  synced_at TIMESTAMPTZ DEFAULT NOW(),
  created_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS doctor_summaries (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL,
  appointment_id INTEGER,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  change_note TEXT,
  prev_version_id INTEGER,
  author_name TEXT,
  author_id TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patient_summaries (
  id SERIAL PRIMARY KEY,
  patient_id INTEGER NOT NULL,
  appointment_id INTEGER,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  change_note TEXT,
  prev_version_id INTEGER,
  author_name TEXT,
  author_id TEXT,
  source TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lab_cases (
  id              SERIAL PRIMARY KEY,
  case_no         TEXT UNIQUE NOT NULL,
  patient_case_no TEXT NOT NULL,
  case_uid        TEXT NOT NULL,
  lab_case_id     INTEGER NOT NULL,
  lab_user_id     INTEGER,
  patient_id      INTEGER REFERENCES patients(id),
  appointment_id  INTEGER REFERENCES appointments(id),
  lab_branch_id   INTEGER DEFAULT 226,
  test_names      TEXT[],
  case_date       DATE,
  case_status     TEXT,
  pdf_file_name   TEXT,
  results_synced  BOOLEAN DEFAULT FALSE,
  raw_list_json   JSONB,
  raw_detail_json JSONB,
  investigation_summary JSONB,
  fetched_at      TIMESTAMPTZ DEFAULT NOW(),
  synced_at       TIMESTAMPTZ
);

DO $$
DECLARE
  item RECORD;
BEGIN
  PERFORM set_config('lock_timeout', '2s', TRUE);

  FOR item IN
    SELECT want.tbl, want.col, want.def
    FROM (VALUES
      ('appointments', 'source', 'TEXT'),
      ('appointments', 'sheet_condition', 'TEXT'),
      ('appointments', 'healthray_id', 'TEXT'),
      ('appointments', 'healthray_clinical_notes', 'TEXT'),
      ('appointments', 'healthray_diagnoses', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'healthray_medications', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'healthray_previous_medications', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'healthray_labs', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'healthray_advice', 'TEXT'),
      ('appointments', 'healthray_investigations', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'healthray_follow_up', 'JSONB'),
      ('appointments', 'bill_paid', 'TEXT'),
      ('appointments', 'bill_created', 'BOOLEAN'),
      ('appointments', 'healthray_patient_id', 'TEXT'),
      ('appointments', 'ai_summary', 'JSONB'),
      ('appointments', 'ai_summary_generated_at', 'TIMESTAMPTZ'),
      ('appointments', 'post_visit_summary', 'JSONB'),
      ('appointments', 'post_visit_summary_generated_at', 'TIMESTAMPTZ'),
      ('appointments', 'prep_steps', 'JSONB DEFAULT ''{"biomarkers":false,"compliance":false,"categorized":false,"assigned":false}''::jsonb'),
      ('appointments', 'biomarkers', 'JSONB DEFAULT ''{}''::jsonb'),
      ('appointments', 'compliance', 'JSONB DEFAULT ''{}''::jsonb'),
      ('appointments', 'category', 'TEXT'),
      ('appointments', 'coordinator_notes', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'opd_vitals', 'JSONB DEFAULT ''{}''::jsonb'),
      ('appointments', 'is_walkin', 'BOOLEAN DEFAULT FALSE'),
      ('appointments', 'age', 'INTEGER'),
      ('appointments', 'sex', 'TEXT'),
      ('appointments', 'visit_count', 'INTEGER DEFAULT 1'),
      ('appointments', 'last_visit_date', 'DATE'),
      ('appointments', 'consultation_id', 'INTEGER'),
      ('appointments', 'checked_in_at', 'TIMESTAMPTZ'),
      ('appointments', 'opd_medications', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'opd_diagnoses', 'JSONB DEFAULT ''[]''::jsonb'),
      ('appointments', 'opd_stopped_medications', 'JSONB DEFAULT ''[]''::jsonb'),
      ('consultations', 'exam_data', 'JSONB'),
      ('medications', 'appointment_id', 'INTEGER'),
      ('medications', 'source', 'TEXT'),
      ('medications', 'document_id', 'INTEGER'),
      ('medications', 'history', 'JSONB DEFAULT ''[]''::jsonb'),
      ('medications', 'parent_medication_id', 'INTEGER REFERENCES medications(id) ON DELETE SET NULL'),
      ('medications', 'support_condition', 'TEXT'),
      ('lab_results', 'appointment_id', 'INTEGER'),
      ('lab_results', 'document_id', 'INTEGER'),
      ('vitals', 'appointment_id', 'INTEGER'),
      ('vitals', 'waist', 'REAL'),
      ('vitals', 'body_fat', 'REAL'),
      ('vitals', 'muscle_mass', 'REAL'),
      ('vitals', 'pulse', 'REAL'),
      ('vitals', 'bp_standing_sys', 'REAL'),
      ('vitals', 'bp_standing_dia', 'REAL'),
      ('vitals', 'source', 'TEXT'),
      ('documents', 'reviewed', 'BOOLEAN DEFAULT FALSE'),
      ('doctors', 'healthray_id', 'INTEGER'),
      ('active_visits', 'status', 'TEXT DEFAULT ''scheduled'''),
      ('active_visits', 'step_data', 'JSONB DEFAULT ''{}''::jsonb'),
      ('referrals', 'appointment_id', 'INTEGER'),
      ('patient_summaries', 'heading_greeting', 'TEXT'),
      ('patient_summaries', 'heading_accent', 'TEXT'),
      ('lab_cases', 'investigation_summary', 'JSONB'),
      ('lab_cases', 'case_source', 'TEXT'),
      ('lab_cases', 'retry_count', 'INTEGER DEFAULT 0'),
      ('lab_cases', 'last_retry_at', 'TIMESTAMPTZ'),
      ('lab_cases', 'retry_abandoned', 'BOOLEAN DEFAULT FALSE'),
      ('lab_cases', 'pdf_storage_path', 'TEXT'),
      ('lab_cases', 'pdf_unavailable', 'BOOLEAN DEFAULT FALSE'),
      ('lab_cases', 'pdf_attempt_count', 'INTEGER DEFAULT 0'),
      ('lab_cases', 'pdf_first_attempt_at', 'TIMESTAMPTZ'),
      ('lab_cases', 'pdf_last_attempt_at', 'TIMESTAMPTZ'),
      ('lab_cases', 'pdf_next_attempt_at', 'TIMESTAMPTZ'),
      ('lab_cases', 'pdf_blank_checked_at', 'TIMESTAMPTZ')
    ) AS want(tbl, col, def)
    WHERE NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = want.tbl
        AND c.column_name = want.col
    )
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN %I %s', item.tbl, item.col, item.def);
  END LOOP;

  FOR item IN
    SELECT want.name, want.def
    FROM (VALUES
      ('idx_appt_healthray', 'CREATE UNIQUE INDEX idx_appt_healthray ON appointments(healthray_id) WHERE healthray_id IS NOT NULL'),
      ('idx_doc_healthray', 'CREATE UNIQUE INDEX idx_doc_healthray ON doctors(healthray_id) WHERE healthray_id IS NOT NULL'),
      ('idx_medications_parent', 'CREATE INDEX idx_medications_parent ON medications(parent_medication_id)'),
      ('idx_doctor_summaries_patient', 'CREATE INDEX idx_doctor_summaries_patient ON doctor_summaries(patient_id, version DESC)'),
      ('idx_patient_summaries_patient', 'CREATE INDEX idx_patient_summaries_patient ON patient_summaries(patient_id, version DESC)'),
      ('idx_lab_cases_patient', 'CREATE INDEX idx_lab_cases_patient ON lab_cases(patient_id)'),
      ('idx_lab_cases_appt', 'CREATE INDEX idx_lab_cases_appt ON lab_cases(appointment_id)'),
      ('idx_lab_cases_date', 'CREATE INDEX idx_lab_cases_date ON lab_cases(case_date)'),
      ('idx_lab_cases_pending', 'CREATE INDEX idx_lab_cases_pending ON lab_cases(results_synced) WHERE results_synced = FALSE'),
      ('idx_lab_cases_pdf_retry', 'CREATE INDEX idx_lab_cases_pdf_retry ON lab_cases(pdf_next_attempt_at) WHERE pdf_storage_path IS NULL AND COALESCE(pdf_unavailable, FALSE) = FALSE')
    ) AS want(name, def)
    WHERE to_regclass('public.' || want.name) IS NULL
  LOOP
    EXECUTE item.def;
  END LOOP;
END
$$;
