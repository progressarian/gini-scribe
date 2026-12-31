import { memo } from "react";
import { Activity } from "lucide-react";
import DiagnosisTextBox from "../diagnosis/DiagnosisTextBox";
import SectionTitle from "../giniflow/SectionTitle";
import { useDiagnosisTextEditor } from "../../queries/hooks/useDiagnosisTextEditor";

import "../../styles/giniflow-station.css";
const VisitDiagnoses = memo(function VisitDiagnoses({ patientId }) {
  const editor = useDiagnosisTextEditor(patientId);
  return (
    <div className="gf gf-layer" id="diagnoses">
      <section className="dp-sec" aria-label="Diagnoses">
        <SectionTitle icon={Activity}>Diagnoses</SectionTitle>
        <DiagnosisTextBox editor={editor} />
      </section>
    </div>
  );
});

export default VisitDiagnoses;
