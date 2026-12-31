import { errorText } from "../../lib/errorText";
import { memo, useState } from "react";
import { Pill, TriangleAlert } from "lucide-react";
import MedicineGroup from "../giniflow/MedicineGroup";
import { groupMedicineCard } from "../../../shared/medicineCardGroups.js";
import LoadingRows from "../giniflow/LoadingRows";
import { LabEmpty } from "../giniflow/lab/LabSection";
import PdfViewerModal from "./PdfViewerModal";
import {
  patientMedicineCardPath,
  usePatientMedicineCard,
} from "../../queries/hooks/useMedicineCard";
import "../../styles/giniflow-station.css";
import "../../pages/giniflow/RxStationPage.css";

const VisitMedCard = memo(function VisitMedCard({ patient, appointmentId }) {
  const [viewing, setViewing] = useState(null);
  const { data, isLoading, isError, error, refetch } = usePatientMedicineCard(
    patient?.id,
    appointmentId,
  );
  const groups = groupMedicineCard(data);

  const view = () => {
    const title = `Medicine card — ${patient.name || "patient"}`;
    setViewing({
      url: patientMedicineCardPath(patient.id, appointmentId),
      mimeType: "application/pdf",
      fileName: title,
      title,
    });
  };

  return (
    <div className="panel-body">
      <div className="gf gf-layer rx-room">
        <section className="dp-sec" aria-label="Medicine card">
          <div className="hr-case-top">
            <div className="dp-sec-title">Medicine card</div>
            <button
              type="button"
              className="st-btn"
              disabled={!groups.length}
              title={
                groups.length
                  ? "The patient's medicines by time of day, to take home with the prescription"
                  : "No medicines on the card"
              }
              onClick={view}
            >
              View medicine card
            </button>
          </div>
          <div className="dp-hint">
            The full card, including medicines from outside Gini — the patient takes those too.
          </div>
          {isLoading && <LoadingRows label="Loading the medicine card" rows={5} />}
          {isError && !data && (
            <div role="alert">
              <LabEmpty
                icon={TriangleAlert}
                title="Unable to load the medicine card"
                action={{ label: "Try again", onClick: () => refetch() }}
              >
                {errorText(error)}
              </LabEmpty>
            </div>
          )}
          {data && !groups.length && (
            <LabEmpty icon={Pill} title="No active medicines">
              Medicines appear here once they are on the patient&apos;s prescription.
            </LabEmpty>
          )}
          {groups.map((group) => (
            <MedicineGroup group={group} key={group.key} />
          ))}
        </section>
      </div>
      {viewing && <PdfViewerModal src={viewing} printable onClose={() => setViewing(null)} />}
    </div>
  );
});

export default VisitMedCard;
