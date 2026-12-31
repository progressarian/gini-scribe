import { Printer, RefreshCw } from "lucide-react";
import Ico from "./Ico";
import RxVisitDates from "./RxVisitDates";
import MedicineGroup from "./MedicineGroup";
import { groupMedicineCard } from "../../../shared/medicineCardGroups.js";
import { doctorLabel } from "../../../shared/labOnly.js";

const differenceText = (other) =>
  [other.dose, other.frequency, other.timing].filter(Boolean).join(" · ") || "no dose written";

function SharedMedicine({ other }) {
  if (!other) return null;
  return (
    <div className="pc-meta">
      <span className={`badge ${other.differs ? "b-amb" : "b-ink"}`}>
        {other.changeType === "paused"
          ? `${doctorLabel(other.doctorName)} put this on hold`
          : other.differs
            ? `Also by ${doctorLabel(other.doctorName)} — different: ${differenceText(other)}`
            : `Prescribed by both — also ${doctorLabel(other.doctorName)}`}
      </span>
    </div>
  );
}

function PrintActions({ prescription, printing, reissuing, onView, onPrint, onReissue }) {
  const { canPrint, rxDraft, rxStale, rxFromHealthray, side } = prescription;
  const hasCard = prescription.card?.counts?.total > 0;
  return (
    <div className="dp-acts rx-pane__acts">
      {canPrint ? (
        <>
          <button type="button" className="st-btn" onClick={() => onView(prescription, "rx")}>
            {rxFromHealthray ? "View HealthRay Rx" : rxDraft ? "View draft" : "View prescription"}
          </button>
          <button
            type="button"
            className="st-btn st-btn-grn"
            disabled={!!printing}
            onClick={() => onPrint(prescription, "rx")}
          >
            <Ico as={Printer} />
            {printing === `rx:${side}`
              ? "Preparing…"
              : rxDraft
                ? "Print draft"
                : "Print prescription"}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="st-btn"
          disabled={reissuing}
          onClick={() => onReissue(prescription)}
        >
          <Ico as={reissuing || rxStale ? RefreshCw : Printer} />
          {reissuing ? "Working…" : rxStale ? "Re-issue prescription" : "Generate prescription"}
        </button>
      )}
      <button
        type="button"
        className="st-btn"
        disabled={!hasCard || !!printing}
        title={hasCard ? undefined : "No medicines on the card"}
        onClick={() => onPrint(prescription, "card")}
      >
        <Ico as={Printer} />
        {printing === `card:${side}` ? "Preparing…" : "Print medicine card"}
      </button>
    </div>
  );
}

export default function DoctorPrescription({
  prescription,
  visitId,
  fromDate,
  readOnly,
  printing,
  reissuing,
  onView,
  onPrint,
  onReissue,
  onToast,
}) {
  const { side, doctorName, done, card, stopped, counselling, visitDates } = prescription;
  const headingId = `rx-doctor-${side}`;

  return (
    <section className="rx-doctor" aria-labelledby={headingId}>
      <div className="dp-sec">
        <h3 className="rx-doctor__name" id={headingId}>
          {doctorLabel(doctorName)}&apos;s prescription
        </h3>
        {!done && (
          <p className="dp-hint" role="status">
            {doctorLabel(doctorName)} has not finished with this patient yet.
          </p>
        )}
        <PrintActions
          prescription={prescription}
          printing={printing}
          reissuing={reissuing}
          onView={onView}
          onPrint={onPrint}
          onReissue={onReissue}
        />
      </div>

      {counselling?.hasChanges && (
        <div className="dp-sec">
          <div className="dp-sec-title">Read this to the patient</div>
          <p className="dp-hint">{counselling.hindi}</p>
          <p className="dp-hint">{counselling.english}</p>
        </div>
      )}

      {visitDates && (
        <RxVisitDates
          key={`${visitId}:${side}`}
          visitId={visitId}
          doctor={side}
          fromDate={fromDate}
          dates={visitDates}
          readOnly={readOnly}
          onToast={onToast}
        />
      )}

      {done && (
        <div className="dp-sec">
          <div className="dp-sec-title">Medicines</div>
          {!card?.groups?.length && <div className="empty-note">No medicines prescribed.</div>}
          {groupMedicineCard(card).map((group) => (
            <MedicineGroup
              key={group.key}
              group={group}
              renderNote={(medicine) => <SharedMedicine other={medicine.alsoBy} />}
            />
          ))}
        </div>
      )}

      {stopped?.length > 0 && (
        <div className="dp-sec">
          <div className="dp-sec-title">Stopped today</div>
          {stopped.map((medicine) => (
            <div className="test-row" key={medicine.name}>
              <div className="tr-name">
                {medicine.name}
                {medicine.stillGivenBy && (
                  <div className="pc-meta">
                    <span className="badge b-amb">
                      {medicine.stillGivenBy} still prescribes this — check with the doctors before
                      telling the patient
                    </span>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
