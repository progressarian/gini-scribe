import { History } from "lucide-react";
import LoadFailed from "../billing/reportView/LoadFailed";
import LoadingRows from "../giniflow/LoadingRows";
import { LabEmpty } from "../giniflow/lab/LabSection";
import StatusTag from "../medicineRequests/StatusTag";
import { stateIn } from "../medicineRequests/requestStates";
import ConfirmModal from "../ui/ConfirmModal";
import { useCollectionHistory } from "../../queries/hooks/useMedicineCollection";
import { dayText } from "./dayText";
import { MARKS, reasonText } from "./collectionStates";

function HistoryTable({ rows }) {
  return (
    <div className="mcol-table" role="region" tabIndex={0} aria-label="Collection history">
      <table className="brpt-table">
        <thead>
          <tr>
            <th scope="col">Medicine</th>
            <th scope="col">Date</th>
            <th scope="col">Status</th>
            <th scope="col">Reason</th>
            <th scope="col">Marked by</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td>
                <strong className="mcol-cell">{row.medicine}</strong>
              </td>
              <td>{dayText(row.collected_date)}</td>
              <td>
                <StatusTag state={stateIn(MARKS, row.status, "given")} />
              </td>
              <td>
                {row.status === "given" ? "—" : reasonText(row.reason)}
                {row.qty_note ? <small className="mcol-cell-sub">{row.qty_note}</small> : null}
              </td>
              <td>{row.marked_by || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CollectionHistoryDialog({ patient, onClose }) {
  const query = useCollectionHistory(patient.patient_id);
  const rows = query.data?.history || [];
  return (
    <ConfirmModal
      open
      variant="brand"
      width={820}
      icon={History}
      title={`Collection history · ${patient.patient_name}${patient.file_no ? ` (${patient.file_no})` : ""}`}
      cancelLabel="Close"
      onCancel={onClose}
      message={
        <div className="gf-tokens mcol-history">
          {query.isLoading ? (
            <LoadingRows label="Loading history" rows={4} />
          ) : !query.data ? (
            <LoadFailed
              title="Unable to load history"
              error={query.error}
              onRetry={query.refetch}
            />
          ) : rows.length ? (
            <HistoryTable rows={rows} />
          ) : (
            <LabEmpty icon={History} title="No collection recorded yet" />
          )}
        </div>
      }
    />
  );
}
