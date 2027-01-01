import { useState } from "react";
import { CircleCheck, DoorOpen, Footprints, SkipForward } from "lucide-react";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import useAuthStore from "../../stores/authStore";
import { toast } from "../../stores/uiStore";
import { useOnFloorHolds } from "../../queries/hooks/useCareFollowups";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import LoadFailed from "../../components/billing/reportView/LoadFailed";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import InfoTip from "../../components/ui/InfoTip";
import { PatientCell } from "./FollowupCells";
import { HoldDoneDialog, HoldSkipDialog } from "./FollowupDialogs";
import { clockText } from "./followupText";
import { doctorLabel } from "../../../shared/labOnly.js";
import TableLoading from "../../components/ui/TableLoading";

function Referrals({ row }) {
  if (!row.referrals.length) return <span className="dreq__muted">Referral</span>;
  return row.referrals.map((r, i) => (
    <div key={`${r.target}-${i}`} className="cfu-what">
      {r.target}
      {r.where ? <span className="dreq__muted"> · at {r.where}</span> : null}
    </div>
  ));
}

export default function OnFloorHolds() {
  useGiniflowLive();
  const { data, isLoading, isFetching, isError, error, refetch } = useOnFloorHolds();
  const canSkip = hasCapability(
    useAuthStore((st) => st.currentDoctor),
    CAPABILITIES.CARE_HOLD_SKIP,
  );
  const [dialog, setDialog] = useState(null);
  const waiting = data?.waiting || [];
  const done = data?.done || [];

  if (data && !data.ready) return null;

  const close = (message) => {
    setDialog(null);
    toast(message, "success");
  };

  return (
    <>
      <LabSection
        icon={Footprints}
        title="On the floor now — waiting for you"
        count={data ? waiting.length : "–"}
        tone={waiting.length ? "results" : undefined}
        action={
          <InfoTip label="patients waiting for you">
            {data?.blocking
              ? "Referred today and still in the building. The Rx desk explains the prescription only after you press Done."
              : "Referred today and still in the building. Press Done once you have seen them."}
          </InfoTip>
        }
        className="dreq-card bill-stack cfu-floor"
      >
        {isLoading && (
          <LoadingRows className="dreq-loading" label="Loading patients waiting" rows={2} />
        )}
        {isError && !data && (
          <LoadFailed
            title="Could not load the patients waiting for you"
            error={error}
            onRetry={refetch}
          />
        )}
        {data && !waiting.length && (
          <LabEmpty icon={DoorOpen} title="Nobody referred is waiting for you right now." />
        )}

        {waiting.length > 0 && (
          <div className="fset__scroll fset__scroll--wide">
            <TableLoading loading={isFetching} />
            <table
              className="flow-table"
              aria-label="Referred patients waiting for the Care Coordinator"
            >
              <thead>
                <tr>
                  {["Patient", "Referred to", "Where now", "Waiting", "Actions"].map((column) => (
                    <th key={column} scope="col">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {waiting.map((row) => (
                  <tr key={row.visitId}>
                    <td data-label="Patient">
                      <PatientCell {...row} extra={doctorLabel(row.doctorName)} />
                    </td>
                    <td data-label="Referred to">
                      <Referrals row={row} />
                    </td>
                    <td data-label="Where now">{row.statusLabel}</td>
                    <td data-label="Waiting">
                      <strong>{row.minutes} min</strong>
                    </td>
                    <td className="cfu-acts">
                      <div>
                        <button
                          type="button"
                          className="flow-btn flow-btn-primary flow-btn-mini cfu-acts__main"
                          aria-label={`Done with ${row.name} — send to the Rx desk`}
                          onClick={() => setDialog({ kind: "done", row })}
                        >
                          <Ico as={CircleCheck} size={13} /> Done — send to Rx desk
                        </button>
                        {canSkip && (
                          <button
                            type="button"
                            className="flow-btn flow-btn-ghost flow-btn-mini"
                            aria-label={`Send ${row.name} on without the Care Coordinator`}
                            onClick={() => setDialog({ kind: "skip", row })}
                          >
                            <Ico as={SkipForward} size={13} /> Skip
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {done.length > 0 && (
          <details className="cfu-floor__done">
            <summary>Sent on today ({done.length})</summary>
            <ul>
              {done.map((row) => (
                <li key={row.visitId}>
                  <strong>{row.name}</strong> · {row.fileNo || "no file no"} ·{" "}
                  {row.holdStatus === "skipped" ? "Sent on without you" : row.decisionLabel}
                  {row.note ? ` — ${row.note}` : ""}
                  <span className="dreq__muted">
                    {" "}
                    · {row.doneBy || "System"} {clockText(row.doneAt)}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </LabSection>

      {dialog?.kind === "done" && (
        <HoldDoneDialog row={dialog.row} onClose={() => setDialog(null)} onDone={close} />
      )}
      {dialog?.kind === "skip" && (
        <HoldSkipDialog row={dialog.row} onClose={() => setDialog(null)} onDone={close} />
      )}
    </>
  );
}
