-- "Consult a doctor" in the patient app: the patient picks a department, then
-- the doctor they want, and the request on /desk-requests names that doctor.
-- Departments are groups and doctors are the options inside them, under one new
-- service id "doctor", so staff manage the list at /settings/app like any other
-- booking service. Seeded from the consultant list (Gini Health India Pvt Ltd).
--
-- Re-runnable: the check is rebuilt, and each row is added only when missing.
BEGIN;

SET LOCAL lock_timeout = '5s';

ALTER TABLE app_service_options DROP CONSTRAINT IF EXISTS app_service_options_service_id_check;
ALTER TABLE app_service_options
  ADD CONSTRAINT app_service_options_service_id_check
  CHECK (service_id IN ('xray', 'mri', 'ct', 'machine', 'physio', 'homecare', 'doctor'));

INSERT INTO app_service_options (service_id, name, plan, sort_order, is_active)
SELECT 'doctor', v.name, 'group', v.sort_order, TRUE
  FROM (VALUES
         ('Diabetes', 1),
         ('Internal medicine', 2),
         ('Orthopaedics', 3),
         ('Pulmonology and critical care', 4),
         ('Gastroenterology', 5),
         ('Neurology', 6),
         ('Nephrology', 7),
         ('Urology', 8),
         ('General, plastic and aesthetic surgery', 9),
         ('Obstetrics and gynaecology', 10),
         ('Anaesthesiology', 11)
       ) AS v(name, sort_order)
 WHERE NOT EXISTS (
   SELECT 1 FROM app_service_options o
    WHERE o.service_id = 'doctor' AND o.parent_id IS NULL AND o.name = v.name);

INSERT INTO app_service_options (service_id, parent_id, name, description, plan, sort_order,
                                 is_active)
SELECT 'doctor', p.id, v.name, v.qualification, 'single', v.sort_order, TRUE
  FROM app_service_options p
  JOIN (VALUES
         ('Diabetes', 'Dr. Beant Kaur',
          'MBBS, FID, FIMD · Diabetologist and diabetic foot specialist', 1),
         ('Diabetes', 'Dr. Simranpreet Kaur', 'MBBS, FIDM · Diabetologist', 2),
         ('Internal medicine', 'Dr. Atul Mahajan', 'MBBS, MD (Medicine)', 1),
         ('Internal medicine', 'Dr. Jatin Garg', 'MBBS, DNB (Internal Medicine)', 2),
         ('Internal medicine', 'Dr. Saptarghya Mandal', 'MBBS, MD Medicine', 3),
         ('Internal medicine', 'Dr. Anshul Sharma', 'MD Medicine', 4),
         ('Orthopaedics', 'Dr. Harjoban Singh', 'MBBS, DNB (Orthopaedics)', 1),
         ('Pulmonology and critical care', 'Dr. Rahul Katyal', 'MD (Pulmonary Medicine)', 1),
         ('Gastroenterology', 'Dr. Namit Gupta', 'DM Gastroenterology', 1),
         ('Neurology', 'Dr. Iqbal Singh', 'DM Neurology', 1),
         ('Neurology', 'Dr. Deepak Chadha', 'DM Neurology', 2),
         ('Nephrology', 'Dr. Navjot Kaur', 'DM Nephrology', 1),
         ('Urology', 'Dr. Nitin Aggarwal',
          'MBBS, MS (General Surgery), DNB (Genitourinary Surgery)', 1),
         ('General, plastic and aesthetic surgery', 'Dr. Renu Verma Singla',
          'MBBS, MS (General Surgery), M.Ch (Plastic Surgery)', 1),
         ('Obstetrics and gynaecology', 'Dr. Deepika Gupta', 'MBBS, MD (Obs & Gynae)', 1),
         ('Anaesthesiology', 'Dr. Sonia Aneja', 'MBBS, MD (Anaesthesia)', 1)
       ) AS v(department, name, qualification, sort_order)
    ON v.department = p.name
 WHERE p.service_id = 'doctor' AND p.parent_id IS NULL AND p.plan = 'group'
   AND NOT EXISTS (
     SELECT 1 FROM app_service_options o WHERE o.parent_id = p.id AND o.name = v.name);

COMMIT;
