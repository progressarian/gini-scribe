import { errorText } from "../../lib/errorText";
import { memo } from "react";
import { CircleStop, Pill, TriangleAlert, UserRound } from "lucide-react";
import LoadingRows from "../giniflow/LoadingRows";
import { LabEmpty } from "../giniflow/lab/LabSection";
import RxMedicineCells from "../giniflow/RxMedicineCells";
import SectionTitle from "../giniflow/SectionTitle";
import { externalRows, prescribedRows } from "../../lib/prescriptionView";
import { doctorLabel } from "../../../shared/labOnly.js";
import { formatDate } from "../../../shared/dateFormat.js";

import "../../styles/giniflow-station.css";

const ROW_CLASS = { stopped: " rx-gone", new: " rx-isnew", changed: " rx-ischanged" };

const rowClass = (row) =>
  `rx-row${ROW_CLASS[row.change_type] || ""}${
    row.approval_status === "pending" ? " rx-proposed" : ""
  }`;

function MedicineTable({ rows }) {
  return (
    <>
      <div className="rx-thead">
        <span className="rx-num">#</span>
        <span className="rx-main">Medicine</span>
        <span className="rx-col-dose">Dose</span>
        <span className="rx-col-timing">Timing</span>
        <span className="rx-col-for">For</span>
      </div>
      {rows.map((row, i) => (
        <div className="rx-item" key={row.id}>
          <div className={rowClass(row)}>
            <div className="rx-num">{i + 1}.</div>
            <RxMedicineCells item={row} />
          </div>
        </div>
      ))}
    </>
  );
}

const VisitMedications = memo(function VisitMedications({ query }) {
  const { data, isLoading, isError, error, refetch } = query;
  const rows = prescribedRows(data);
  const external = externalRows(data);
  const stopped = data?.stopped || [];

  return (
    <div className="gf gf-layer" id="medications">
      <section className="csec" aria-label="Prescription">
        <div className="cs-head">
          <SectionTitle icon={Pill}>Prescription</SectionTitle>
          {data && (
            <span className="cs-sub">
              {rows.length} medicine{rows.length === 1 ? "" : "s"}
            </span>
          )}
          {data?.lastUpdated && (
            <div className="cs-head-r">
              <span className="badge b-ink">Last updated: {formatDate(data.lastUpdated)}</span>
            </div>
          )}
        </div>
        {isLoading && <LoadingRows label="Loading the prescription…" type="table" rows={5} />}
        {isError && !data && (
          <div role="alert">
            <LabEmpty
              icon={TriangleAlert}
              title="Unable to load the medicines"
              action={{ label: "Try again", onClick: () => refetch() }}
            >
              {errorText(error)}
            </LabEmpty>
          </div>
        )}
        {data && !rows.length && (
          <LabEmpty icon={Pill} title="No active medicines">
            Medicines appear here once they are added at the MO or doctor station.
          </LabEmpty>
        )}
        {rows.length > 0 && <MedicineTable rows={rows} />}
        {external.length > 0 && (
          <>
            <div className="cs-head">
              <SectionTitle icon={UserRound}>From other doctors</SectionTitle>
            </div>
            <MedicineTable
              rows={external.map((row) => ({
                ...row,
                reason: [doctorLabel(row.external_doctor), row.reason].filter(Boolean).join(" · "),
              }))}
            />
          </>
        )}
        {stopped.length > 0 && (
          <details>
            <summary>Stopped medicines ({stopped.length})</summary>
            <ul className="fin-list">
              {stopped.map((m, i) => (
                <li key={`${m.medicine_name}-${i}`}>
                  <CircleStop size={12} aria-hidden="true" /> <strong>{m.medicine_name}</strong>
                  {[m.stopped_on && formatDate(m.stopped_on), m.stop_reason]
                    .filter(Boolean)
                    .map((part) => ` · ${part}`)}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
});

export default VisitMedications;
