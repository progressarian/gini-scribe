import { FileText, SearchX, TriangleAlert } from "lucide-react";
import { usePastPrescriptions } from "../../queries/hooks/useGiniflowDoctor";
import DoctorQueueRow from "../../components/giniflow/doctor/DoctorQueueRow";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LoadingRows from "../../components/giniflow/LoadingRows";
import "../../styles/giniflow-station.css";
import { doctorLabel } from "../../../shared/labOnly.js";

const longDay = (iso) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

export default function EarlierPrescriptions({ search, activeId, onOpen }) {
  const searching = search.trim().length >= 2;
  const { data, isLoading, isError, refetch } = usePastPrescriptions(search);
  if (!searching) return null;
  const patients = data?.patients || [];

  return (
    <LabSection
      icon={FileText}
      tone="earlier"
      title="Earlier prescriptions"
      detail="latest one for each patient"
      count={data ? patients.length : undefined}
    >
      {isLoading && <LoadingRows label="Searching earlier prescriptions" rows={2} />}
      {isError && !data && (
        <LabEmpty
          icon={TriangleAlert}
          title="Earlier prescriptions could not be searched"
          action={{ label: "Try again", onClick: () => refetch() }}
        />
      )}
      {data && patients.length === 0 && (
        <LabEmpty icon={SearchX} title="No earlier prescription of yours matches this search" />
      )}
      {patients.length > 0 && (
        <ul className="pt-list">
          {patients.map((p) => {
            const href = `/giniflow/station/doctor/${p.visitId}`;
            return (
              <DoctorQueueRow
                key={p.visitId}
                href={href}
                active={p.visitId === activeId}
                onOpen={() => onOpen(p.visitId)}
                patient={p}
                when={longDay(p.visitDate)}
                meta={[doctorLabel(p.doctorName)]}
              />
            );
          })}
        </ul>
      )}
    </LabSection>
  );
}
