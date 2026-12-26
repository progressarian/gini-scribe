export const NOTE_LAB_SOURCES = ["healthray", "prescription_parsed"];

export const OWN_REPORT_VALUE_SQL = (column, link) => `
  source = 'report_extract' AND document_id IN (
    SELECT d.id FROM documents d
     WHERE d.patient_id = $1
       AND ${
         column === "lab_case_no"
           ? `d.notes = 'lab_case:' || ${link}`
           : `${link} IN (d.giniflow_lab_order_id, d.giniflow_extra_report_of)`
       })`;
