CREATE OR REPLACE FUNCTION crm.registration_referral_source(p_patient_id integer)
RETURNS TABLE (
  answer_type text,
  doctor_id   uuid,
  doctor_name text,
  free_text   text
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = crm, public, pg_temp AS $$
  SELECT s.answer_type, s.doctor_id, d.full_name, s.free_text
    FROM crm.patient_referral_sources s
    LEFT JOIN crm.doctors d ON d.id = s.doctor_id
   WHERE s.patient_id = p_patient_id;
$$;

COMMENT ON FUNCTION crm.registration_referral_source(integer) IS
  'The recorded answer to "who referred you?" for one patient, for the Edit '
  'patient form. Returns the answer only, never referral or revenue data.';

REVOKE ALL ON FUNCTION crm.registration_referral_source(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.registration_referral_source(integer) TO crm_registration;
GRANT EXECUTE ON FUNCTION crm.registration_referral_source(integer) TO crm_app;

CREATE OR REPLACE FUNCTION crm.correct_referral_source(
  p_patient_id    integer,
  p_answer_type   text,
  p_doctor_id     uuid DEFAULT NULL,
  p_free_text     text DEFAULT NULL,
  p_captured_by   uuid DEFAULT NULL,
  p_patient_phone text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = crm, public, pg_temp AS $$
DECLARE
  v_text    text := nullif(btrim(coalesce(p_free_text, '')), '');
  v_current text;
BEGIN
  SELECT s.answer_type INTO v_current
    FROM crm.patient_referral_sources s
   WHERE s.patient_id = p_patient_id
     FOR UPDATE;

  IF NOT FOUND THEN
    RETURN crm.record_referral_source(
      p_patient_id, p_answer_type, p_doctor_id, p_free_text, p_captured_by, 'GACH', p_patient_phone);
  END IF;

  IF v_current = 'doctor' THEN RETURN false; END IF;

  IF p_answer_type NOT IN ('doctor', 'free_text', 'none_self') THEN
    RAISE EXCEPTION 'Unknown referral answer type: %', p_answer_type;
  END IF;
  IF p_answer_type = 'doctor' AND p_doctor_id IS NULL THEN
    RAISE EXCEPTION 'A doctor answer needs a doctor';
  END IF;
  IF p_answer_type = 'free_text' AND v_text IS NULL THEN
    RAISE EXCEPTION 'A free-text answer needs text';
  END IF;

  UPDATE crm.patient_referral_sources
     SET answer_type = p_answer_type,
         doctor_id   = CASE WHEN p_answer_type = 'doctor' THEN p_doctor_id END,
         free_text   = CASE WHEN p_answer_type = 'free_text' THEN v_text END,
         captured_by = coalesce(p_captured_by, captured_by),
         captured_at = now(),
         updated_at  = now()
   WHERE patient_id = p_patient_id;

  IF p_answer_type = 'doctor' THEN
    PERFORM crm.link_registration_attribution(p_patient_id, p_doctor_id, p_patient_phone);
  END IF;

  RETURN true;
END $$;

COMMENT ON FUNCTION crm.correct_referral_source(integer, text, uuid, text, uuid, text) IS
  'Corrects a recorded referral answer from the Edit patient form. A doctor '
  'answer is final: it has already verified a referral for that doctor.';

REVOKE ALL ON FUNCTION crm.correct_referral_source(integer, text, uuid, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm.correct_referral_source(integer, text, uuid, text, uuid, text)
  TO crm_registration;
GRANT EXECUTE ON FUNCTION crm.correct_referral_source(integer, text, uuid, text, uuid, text)
  TO crm_app;

INSERT INTO crm.schema_migrations (version)
VALUES ('2027-03-28_crm_referral_correction')
ON CONFLICT DO NOTHING;
