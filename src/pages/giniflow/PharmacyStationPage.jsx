import { errorText } from "../../lib/errorText";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  usePharmacyQueue,
  usePharmacyPatient,
  useDispenseItem,
  useDispenseAll,
  useEndVisit,
  useSendCard,
  useHandoverPatient,
  useHandoverDispense,
  useHandoverDispenseAll,
} from "../../queries/hooks/useGiniflowPharmacy";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  CircleCheck,
  CirclePause,
  Clock,
  DoorOpen,
  HeartPulse,
  Info,
  LogOut,
  PackageCheck,
  Pill,
  Printer,
  Receipt,
  Search,
  TriangleAlert,
  X,
} from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import StationBar from "../../components/giniflow/StationBar";
import CounsellingNote from "./pharmacy/CounsellingNote";
import DispenseCard from "./pharmacy/DispenseCard";
import { clockOrTiming } from "../../components/giniflow/DoseTimesField";
import "../../styles/giniflow-station.css";
import StationDateFilter, {
  StationPastDayBanner,
  onDay,
} from "../../components/giniflow/StationDateFilter";
import useStationDate from "../../hooks/useStationDate";
import { longDay } from "../../components/billing/counter/CounterDate";
import StationNotice from "../../components/giniflow/StationNotice";
import useAuthStore from "../../stores/authStore";
import { printRxHref } from "../../queries/hooks/useGiniflowRx";
import { PdfButton } from "../../components/billing/counter/PdfViewer";
import { Link, useNavigate } from "react-router-dom";
import { useCreateBill } from "../../queries/hooks/usePharmacyBills";
import { hasCapability, CAPABILITIES } from "../../../shared/permissions";
import { isPathHiddenForRole } from "../../config/routes";
import useDismiss from "../../components/giniflow/lab/useDismiss";
import RecentConsultChip from "../../components/giniflow/RecentConsultChip";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import LoadingRows from "../../components/giniflow/LoadingRows";
import Tag, { Avatar } from "../../components/giniflow/StationTag";
import InfoTip from "../../components/ui/InfoTip";
import ListResizer, { useListWidth } from "../../components/ui/ListResizer";
import SearchBox from "../../components/ui/SearchBox";
import "../../components/giniflow/lab/labRoom.css";
import "./RxStationPage.css";
import "./PharmacyStationPage.css";
import { doctorLabel } from "../../../shared/labOnly.js";

// The pharmacy station — gini-stations.html `#s-pharmacy` + `#pharmPane`.
//
// Design: docs/gini-flow/16-PHARMACY-STATION-PLAN.md
//
// The last station on the floor. When it marks a patient dispensed the visit
// ends, so the blanket button confirms first and says what it does — the same
// contract the board's Done drop follows (BQ-03).

const DONE_WIDTH = { min: 340, max: 860, initial: 520, key: "giniflow.pharmacy.doneWidth" };

const clock = (iso) =>
  iso
    ? new Date(iso).toLocaleTimeString("en-IN", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: "Asia/Kolkata",
      })
    : "—";

const useTick = (intervalMs = 30_000) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
};

const minutesSince = (iso, now) =>
  iso ? Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000)) : null;

// The 10-minute `pharmacy` budget, coloured the way every other station's timer
// is. The server sends the budget with the card so the two cannot disagree.
const timerTone = (minutes, budget) => {
  if (!budget || minutes === null) return "";
  const pct = (minutes / budget) * 100;
  if (pct > 100) return " late";
  if (pct >= 80) return " near";
  return "";
};

const PRIORITY_CHIP = {
  urgent: { cls: "pri-urgent", label: "Urgent", icon: TriangleAlert },
  high: { cls: "pri-high", label: "High", icon: ArrowUp },
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const ageSex = (p) => `${p.age ?? ""}${(p.sex || "")[0] || ""}`;

function PaneError({ error, onRetry }) {
  return (
    <div role="alert">
      <LabEmpty
        icon={TriangleAlert}
        title="Unable to load this patient"
        action={{ label: "Try again", onClick: onRetry }}
      >
        {errorText(error)}
      </LabEmpty>
    </div>
  );
}

function HandoverPane({ patientId, onClose, onToast }) {
  const { data, isLoading, isError, error, refetch } = useHandoverPatient(patientId);
  const dispense = useHandoverDispense();
  const dispenseAll = useHandoverDispenseAll();
  const [reasonFor, setReasonFor] = useState(null);
  const [reason, setReason] = useState("");
  const [changing, setChanging] = useState(null);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const busy = dispense.isPending || dispenseAll.isPending || !!data?.blockedReason;

  const mark = (medicationId, status, why = null) =>
    dispense.mutate(
      { patientId, medicationId, status, reason: why },
      {
        onSuccess: (r) => {
          setReasonFor(null);
          setReason("");
          setChanging(null);
          onToast(status === "given" ? `${r.name} dispensed` : `${r.name} — not given`);
        },
        onError: (e) => onToast(e?.response?.data?.error || "Could not record that"),
      },
    );

  const cancelChange = () => {
    setReasonFor(null);
    setReason("");
    setChanging(null);
  };

  const markAll = () =>
    dispenseAll.mutate(
      { patientId },
      {
        onSuccess: (r) =>
          onToast(
            r.alreadyDone
              ? "Nothing left to dispense"
              : `${r.marked} ${r.marked === 1 ? "medicine" : "medicines"} dispensed`,
          ),
        onError: (e) => onToast(e?.response?.data?.error || "Could not dispense those"),
      },
    );

  return (
    <div className="detail-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="detail-pane" role="dialog" aria-label="Medicines owed">
        <div className="dp-head">
          <div className="dp-title-row">
            <button className="rbtn" type="button" onClick={onClose}>
              <Ico as={ArrowLeft} /> Back
            </button>
            <div className="rx-pane__who">
              <div className="dp-name">
                {data?.name || "…"} <RecentConsultChip recent={data?.recentConsult} detail />
              </div>
              <div className="dp-meta">{data?.fileNo}</div>
            </div>
            {data && (
              <Tag tone={data.gone ? "ink" : "blu"}>{data.gone ? "Has left" : data.station}</Tag>
            )}
          </div>
        </div>
        <div className="dp-scroll">
          <div className="dp-inner">
            {isLoading && <LoadingRows label="Loading the medicines" rows={4} />}
            {isError && !data && <PaneError error={error} onRetry={refetch} />}
            {data && (
              <>
                <div className="dp-sec">
                  <div className="dp-hint">
                    Prescribed on HealthRay, so there is no Gini Flow prescription to close. Marking
                    a medicine here records the handover only — it does not end the visit.
                  </div>
                  {data.blockedReason && (
                    <div className="dp-hint lab-blocked">
                      <Ico as={CirclePause} /> {data.blockedReason}
                    </div>
                  )}
                </div>
                <div className="dp-sec">
                  <div className="dp-sec-title">Medicines owed</div>
                  <div className="ph-tally">
                    <span className="ph-tally-g">{data.given} given</span>
                    <span>{data.pending} owed</span>
                    {data.notGiven > 0 && (
                      <span className="ph-tally-r">{data.notGiven} not given</span>
                    )}
                  </div>
                  <div className="pt-list">
                    {data.items.map((i) => (
                      <div key={i.medicationId} className="pt-card">
                        <div className="pc-body">
                          <div className="pc-name">{i.name}</div>
                          <div className="pc-meta">
                            {[i.dose, i.frequency, clockOrTiming(i), i.forDiagnosis]
                              .filter(Boolean)
                              .join(" · ")}
                          </div>
                          {i.status && (
                            <div className="pc-tests">
                              <Ico as={i.status === "given" ? Check : X} size={12} />{" "}
                              {i.status === "given" ? "Given" : "Not given"}
                              {i.reason ? ` — ${i.reason}` : ""}
                              {i.markedBy ? ` · by ${i.markedBy}` : ""}
                            </div>
                          )}
                        </div>
                        <div className="pc-r">
                          {reasonFor === i.medicationId ? (
                            <form
                              className="mo-prop-form"
                              onSubmit={(e) => {
                                e.preventDefault();
                                if (reason.trim()) mark(i.medicationId, "not_given", reason.trim());
                              }}
                            >
                              <input
                                autoFocus
                                aria-label={`Why ${i.name} was not given`}
                                placeholder="Why not?"
                                value={reason}
                                onChange={(e) => setReason(e.target.value)}
                              />
                              <button
                                className="st-btn st-btn-tl"
                                disabled={busy || !reason.trim()}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                className="st-btn st-btn-ghost"
                                onClick={cancelChange}
                              >
                                Cancel
                              </button>
                            </form>
                          ) : i.status && changing !== i.medicationId ? (
                            <>
                              <Tag
                                tone={i.status === "given" ? "grn" : "amb"}
                                icon={i.status === "given" ? Check : X}
                              >
                                {i.status === "given" ? "Dispensed" : "Not given"}
                              </Tag>
                              <button
                                type="button"
                                className="st-btn st-btn-ghost"
                                disabled={busy}
                                onClick={() => setChanging(i.medicationId)}
                              >
                                Change
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="st-btn st-btn-grn"
                                disabled={busy || i.status === "given"}
                                onClick={() => mark(i.medicationId, "given")}
                              >
                                Dispense
                              </button>
                              <button
                                type="button"
                                className="st-btn st-btn-ghost"
                                disabled={busy}
                                onClick={() => {
                                  setReasonFor(i.medicationId);
                                  setReason(i.reason || "");
                                }}
                              >
                                Not given
                              </button>
                              {changing === i.medicationId && (
                                <button
                                  type="button"
                                  className="st-btn st-btn-ghost"
                                  onClick={cancelChange}
                                >
                                  Cancel
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
                {data.pending > 0 && (
                  <div className="dp-sec">
                    <button
                      type="button"
                      className="st-btn st-btn-grn btn-full"
                      disabled={busy}
                      onClick={markAll}
                    >
                      <Ico as={Check} /> Dispense the remaining {data.pending}
                    </button>
                    <div className="dp-hint">
                      Anything already marked &ldquo;not given&rdquo; is left exactly as it is.
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function HandoverRow({ row, onOpen }) {
  return (
    <button
      type="button"
      className="rxq-row rxq-row--btn ph-handover-row"
      aria-haspopup="dialog"
      onClick={() => onOpen(row)}
    >
      <Avatar name={row.name} />
      <span className="rxq-row__body">
        <span className="si-name">
          {row.name} <RecentConsultChip recent={row.recentConsult} />
        </span>
        <span className="si-meta">
          {[
            ageSex(row),
            row.fileNo,
            plural(row.medicines, "medicine"),
            `written ${clock(row.prescribedAt)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span className="ph-names">
          <Ico as={Pill} size={13} />
          <span>{row.names.join(" · ")}</span>
        </span>
      </span>
      <span className="rxq-row__wait">
        <Tag tone={row.gone ? "ink" : "blu"}>{row.gone ? "Has left" : row.station}</Tag>
        {!row.gone && row.blockedReason && <span className="ph-when">waiting for Rx explain</span>}
      </span>
    </button>
  );
}

function QueueCard({ card, now, onOpen, done }) {
  const minutes = minutesSince(done ? card.dispensedAt : card.since, now);
  const priority = PRIORITY_CHIP[card.priority];
  const shown = card.medicines.slice(0, 5);
  const hidden = card.medicines.length - shown.length;
  const showTags =
    priority ||
    card.stock?.out > 0 ||
    card.stock?.low > 0 ||
    (done && (card.counts.notGiven > 0 || card.counselled));

  return (
    <button
      type="button"
      className={`rxq-row rxq-row--btn ph-pt${priority ? ` ${priority.cls}` : ""}`}
      aria-haspopup="dialog"
      onClick={() => onOpen(card)}
    >
      <Avatar name={card.name} />
      <span className="rxq-row__body">
        <span className="si-name">
          {card.name} <RecentConsultChip recent={card.recentConsult} />
        </span>
        <span className="si-meta">
          {[
            ageSex(card),
            card.fileNo,
            doctorLabel(card.doctor),
            plural(card.counts.gini, "medicine"),
            card.counts.external > 0 && `${card.counts.external} external`,
            done ? `Dispensed ${clock(card.dispensedAt)}` : `Finalized ${clock(card.finalizedAt)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {shown.length > 0 && (
          <span className="ph-names">
            <Ico as={Pill} size={13} />
            <span>
              {shown.join(" · ")}
              {hidden > 0 ? ` +${hidden} more` : ""}
            </span>
          </span>
        )}
        {showTags && (
          <span className="rxq-row__tags">
            {priority && (
              <Tag tone="red" icon={priority.icon}>
                {priority.label}
              </Tag>
            )}
            {card.stock?.out > 0 && (
              <Tag tone="red" icon={TriangleAlert}>
                {card.stock.out} out of stock
              </Tag>
            )}
            {card.stock?.low > 0 && <Tag tone="amb">{card.stock.low} low</Tag>}
            {done && card.counts.notGiven > 0 && (
              <Tag tone="amb">{card.counts.notGiven} not given</Tag>
            )}
            {done && card.counselled && <Tag tone="ink">Counselling done</Tag>}
          </span>
        )}
      </span>
      <span className="rxq-row__wait">
        <Tag
          tone={done ? "grn" : card.blockedReason ? "amb" : "blu"}
          icon={done ? Check : card.blockedReason ? CirclePause : undefined}
        >
          {done ? "Done" : card.blockedReason ? "Rx explain" : "Dispense"}
        </Tag>
        {minutes !== null && (
          <span className={`ph-when${done ? "" : timerTone(minutes, card.waitBudget)}`}>
            <Ico as={Clock} size={12} /> {minutes}m {done ? "ago" : "since finalized"}
          </span>
        )}
      </span>
    </button>
  );
}

const rxCopiesOf = (data) =>
  data.prescriptions?.length ? data.prescriptions : [{ side: undefined, doctorName: "" }];

function PharmacyPane({ visitId, onClose, onToast }) {
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const canPrintRx = hasCapability(role, CAPABILITIES.GINIFLOW_PRINT_RX);
  const canBill = hasCapability(role, CAPABILITIES.PHARMACY_BILL);
  const navigate = useNavigate();
  const createBill = useCreateBill();
  const onBill = () =>
    createBill.mutate(
      { patient_id: data.patientId, sale_type: "opd", visit_id: data.visitId },
      {
        onSuccess: (bill) => navigate(`/pharmacy/billing/${bill.id}`),
        onError: (e) => onToast(e?.response?.data?.error || "Could not start the pharmacy bill"),
      },
    );
  const paneRef = useRef(null);
  const [confirming, setConfirming] = useState(false);
  const { data, isLoading, isError, error, refetch } = usePharmacyPatient(visitId);
  const dispense = useDispenseItem();
  const dispenseAll = useDispenseAll();
  // The counter closes the visit; a station that cannot see the patient leave
  // cannot honestly say they have.
  const canEndVisit = hasCapability(role, CAPABILITIES.GINIFLOW_END_VISIT);
  const endVisit = useEndVisit("pharmacy");
  const onEndVisit = (id, name) =>
    endVisit.mutate(
      { visitId: id },
      {
        onSuccess: (r) => {
          onToast(
            r.unchanged
              ? `${name || "That patient"}'s visit was already closed`
              : `${name || "Patient"} — visit closed without a dispense`,
          );
          onClose();
        },
        onError: (e) => onToast(e?.response?.data?.error || "Could not close that visit"),
      },
    );
  const sendCard = useSendCard();
  useDismiss(!!visitId, onClose, paneRef);

  const busy = dispense.isPending || dispenseAll.isPending || endVisit.isPending;

  const onDispense = (medicine, status, reason) =>
    dispense.mutate(
      { visitId, medicationId: medicine.medicationId, status, reason },
      {
        onSuccess: () =>
          onToast(
            status === "given"
              ? `${medicine.name} dispensed`
              : `${medicine.name} marked not given — ${reason}`,
          ),
        onError: (e) =>
          onToast(e?.response?.data?.error || "Could not mark that — nothing was changed"),
      },
    );

  const onDispenseAll = () =>
    dispenseAll.mutate(
      { visitId },
      {
        onSuccess: (r) => {
          // The card send is not awaited by the API (PH-02), so this cannot
          // claim it arrived — the pane's "Card sent" line reports that once
          // `card_sent_at` comes back on the next poll.
          onToast(
            r.partial
              ? `${data?.name} dispensed the rest · ${r.notGiven.join(", ")} not given · visit closed`
              : `${data?.name} — all dispensed, visit closed · medicine card on its way`,
          );
          setConfirming(false);
          onClose();
        },
        onError: (e) => {
          setConfirming(false);
          onToast(e?.response?.data?.error || "Could not close this visit — nothing was changed");
        },
      },
    );

  // PH-01. A no-op send — the WhatsApp template is not approved yet — says so.
  // A green tick for a message that never left the building is the same mistake
  // as an "all in stock" chip with no inventory behind it.
  const onSend = () =>
    sendCard.mutate(
      { visitId },
      {
        onSuccess: (r) =>
          onToast(
            r.sent
              ? `Medicine card sent to ${data?.name} on WhatsApp`
              : r.reason || "The card was logged, not sent",
          ),
        onError: (e) => onToast(e?.response?.data?.error || "Could not send the card"),
      },
    );

  const totals = data?.totals;
  const blocked = !!data?.blockedByNotGiven;
  const awaitingRx = !!data?.blockedReason;

  return (
    <div className="detail-overlay">
      <div
        className="detail-pane ph-pane"
        ref={paneRef}
        role="dialog"
        aria-label="Pharmacy — dispense"
      >
        <div className="dp-head">
          <div className="dp-title-row">
            <button type="button" className="rbtn" onClick={onClose}>
              <Ico as={ArrowLeft} /> Back
            </button>
            <div className="rx-pane__who">
              <div className="dp-name">
                {data?.name || "…"} <RecentConsultChip recent={data?.recentConsult} detail />
              </div>
              {data && (
                <div className="dp-meta">
                  {[ageSex(data), data.fileNo, doctorLabel(data.doctor) || "Gini Health"]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
            </div>
            {data?.finished && (
              <Tag tone="grn" icon={Check}>
                Visit closed
              </Tag>
            )}
          </div>
          {data?.visitId && (canPrintRx || canBill) && (
            <div className="dp-acts rx-pane__acts">
              {canPrintRx &&
                rxCopiesOf(data).map(({ side, doctorName }) => (
                  <PdfButton
                    key={side || "rx"}
                    className="st-btn"
                    href={printRxHref(data.visitId, side)}
                    title={`Prescription — ${data.name || "patient"}${doctorName ? ` (${doctorLabel(doctorName)})` : ""}`}
                    fileName={`Prescription — ${data.name || "patient"}${doctorName ? ` (${doctorLabel(doctorName)})` : ""}.pdf`}
                  >
                    <Ico as={Printer} /> Print Rx{doctorName ? ` — ${doctorLabel(doctorName)}` : ""}
                  </PdfButton>
                ))}
              {canBill && (
                <button
                  type="button"
                  className="st-btn"
                  disabled={createBill.isPending}
                  onClick={onBill}
                >
                  <Ico as={Receipt} /> {createBill.isPending ? "Opening bill…" : "Pharmacy bill"}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="dp-scroll">
          <div className="dp-inner">
            {isLoading && <LoadingRows label="Loading the medicine card" rows={5} />}
            {isError && !data && <PaneError error={error} onRetry={refetch} />}
            {data && (
              <div className="dp-sec rx-pane__record">
                <span>
                  Finalized {clock(data.finalizedAt)} · {plural(totals.gini, "Gini medicine")}
                  {totals.external ? ` · ${totals.external} external` : ""}
                </span>
                {data.amendedAt && (
                  <Tag tone="amb" icon={TriangleAlert}>
                    Prescription updated {clock(data.amendedAt)} — check the medicines again
                  </Tag>
                )}
              </div>
            )}
            {awaitingRx && !data.finished && (
              <div className="dp-sec">
                <div className="dp-hint lab-blocked">
                  <Ico as={CirclePause} /> {data.blockedReason}
                </div>
              </div>
            )}

            {data?.finished && totals.given === 0 && totals.notGiven === 0 && (
              <div className="dp-sec ph-unmarked">
                Closed without anything being marked at the counter — the visit was ended by the
                HealthRay sync, not from this screen. Nothing records what {data.name} was actually
                handed, so every medicine below shows <strong>Not marked</strong>.
              </div>
            )}

            {data && (
              <CounsellingNote
                note={data.counselling}
                sentAt={data.cardSentAt}
                lastSend={sendCard.data}
                onSend={onSend}
                sending={sendCard.isPending}
              />
            )}

            {data?.stockWarnings?.length > 0 && (
              <div className="dp-sec ph-stock">
                <div className="dp-sec-title ph-stock-title">
                  <Ico as={TriangleAlert} /> Stock warnings for this prescription
                </div>
                {data.stockWarnings.map((w) => (
                  <div className="ph-stock-line" key={w.medicationId}>
                    • <strong>{w.name}</strong> — {w.message}
                  </div>
                ))}
              </div>
            )}

            {data && (
              <div className="dp-sec ph-cardsec">
                <div className="dp-sec-title">Medicine card — full instructions for patient</div>
                <div className="ph-tally">
                  <span className="ph-tally-g">{totals.given} dispensed</span>
                  <span>{totals.pending} to go</span>
                  {totals.notGiven > 0 && (
                    <span className="ph-tally-r">{totals.notGiven} not given</span>
                  )}
                  {totals.external > 0 && <span>{totals.external} external</span>}
                </div>
                <DispenseCard
                  card={data.card}
                  onDispense={onDispense}
                  busy={busy}
                  closed={data.finished || awaitingRx}
                />
              </div>
            )}
          </div>
        </div>

        {data && !data.finished && !confirming && (
          <div className="dp-foot">
            <button
              type="button"
              className="st-btn st-btn-grn"
              disabled={busy || awaitingRx || !totals.gini}
              onClick={() => setConfirming(true)}
            >
              <Ico as={Check} /> {blocked ? "Dispense the rest" : "Mark all dispensed"}
            </button>
            {canEndVisit && (
              <button
                type="button"
                className="st-btn"
                disabled={busy || awaitingRx}
                onClick={() => onEndVisit(visitId, data.name)}
                title={
                  awaitingRx
                    ? "The Rx desk marks the prescription explained before this counter can close the visit"
                    : "The patient has gone without collecting medicines here"
                }
              >
                <Ico as={LogOut} /> Patient left — close visit
              </button>
            )}
          </div>
        )}

        {data && !data.finished && confirming && (
          <div className="dp-foot ph-confirm" role="group" aria-label="Confirm closing the visit">
            <div className="cb-title">
              {blocked
                ? `Dispense the rest and close ${data.name}'s visit?`
                : `Close ${data.name}'s visit?`}
            </div>
            <div className="cb-body">
              {totals.pending > 0
                ? `${plural(totals.pending, "medicine")} will be marked given. `
                : "Every medicine is already marked. "}
              {blocked &&
                `${totals.notGiven} medicine${totals.notGiven === 1 ? " stays" : "s stay"} marked NOT given, with the reason. `}
              The medicine card goes to the patient on WhatsApp. This cannot be undone.
            </div>
            <div className="cb-acts">
              <button
                type="button"
                className="st-btn"
                autoFocus
                onClick={() => setConfirming(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="st-btn st-btn-grn"
                disabled={busy}
                onClick={onDispenseAll}
              >
                {busy ? "Closing…" : blocked ? "Dispense the rest" : "Yes, all dispensed"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// How many closed visits the column shows before it has to be asked. The
// counter works forward, so the last few are the ones anybody scrolls to.

// The filter row across the top. Keys name the four groups the two columns
// below hold, so picking one shows that group and nothing else.
const PHARMACY_FILTERS = [
  { key: "toDispense", label: "To dispense" },
  { key: "onFloor", label: "On HealthRay" },
  { key: "dispensed", label: "Dispensed" },
  { key: "gone", label: "Left unrecorded" },
];

export default function PharmacyStationPage() {
  const canReceiveGoods = useAuthStore((st) =>
    hasCapability(st.currentDoctor?.role, CAPABILITIES.PHARMACY_RECEIVE),
  );
  const stationsHidden = useAuthStore((st) =>
    isPathHiddenForRole(st.currentDoctor?.role, "/giniflow/stations"),
  );
  const [toast, setToast] = useState("");
  const [openVisitId, setOpenVisitId] = useState(null);
  const [handoverOf, setHandoverOf] = useState(null);
  // Both are day-long records, not today's work, so they default closed —
  // the eye should land on the queue, not scroll past 121 finished rows first.
  const [doneOpen, setDoneOpen] = useState(false);
  const [goneOpen, setGoneOpen] = useState(false);
  // Which group the page is narrowed to. "all" is the two-column screen as before.
  const [filter, setFilter] = useState("all");
  // Dispensed is a day's worth of closed visits — 55 by the afternoon. The
  // column opens on the last few, because the counter works forward; the rest
  // are one press away rather than unreachable.
  const toastTimer = useRef(null);
  const now = useTick();
  const [doneWidth, setDoneWidth] = useListWidth(DONE_WIDTH);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 250);
    return () => clearTimeout(t);
  }, [search]);
  const term = search.trim();
  const searching = term.length >= 2;

  const { date, setDate, today } = useStationDate();
  const { data, isLoading, isFetching, isError, error, refetch } = usePharmacyQueue(
    date,
    filter,
    debouncedSearch,
  );
  useGiniflowLive({ date: data?.date });

  const showToast = useCallback((msg) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 4000);
  }, []);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const counts = data?.counts || {
    toDispense: 0,
    stockWarnings: 0,
    dispensed: 0,
    closedElsewhere: 0,
  };
  const dispensed = data?.dispensed || [];
  const toDispense = data?.toDispense || [];
  // Patients still in the building come first: they can still be handed their
  // medicines, and the ones who have gone are a record rather than a worklist.
  const pendingHandover = data?.pendingHandover || [];
  const onFloor = pendingHandover.filter((r) => !r.gone);
  const gone = pendingHandover.filter((r) => r.gone);

  // Whole-day totals from the server. The lists hold only the selected group
  // now, so their lengths would read 0 for every chip but one.
  const filterCounts = data?.groupCounts || {
    toDispense: toDispense.length,
    onFloor: onFloor.length,
    dispensed: dispensed.length,
    gone: gone.length,
  };
  const visibleTotal = Object.values(filterCounts).reduce((a, b) => a + b, 0);
  // A filtered group lives in one column or the other, so only that column is
  // rendered — and it takes the full width instead of leaving a dead half.
  const showLeft = filter === "all" || filter === "toDispense" || filter === "onFloor";
  const showRight = filter === "all" || filter === "dispensed" || filter === "gone";
  const shows = (key) => filter === "all" || filter === key;
  const doneExpanded = doneOpen || filter === "dispensed" || searching;
  const goneExpanded = goneOpen || filter === "gone" || searching;
  const showAll =
    filter === "all" ? undefined : { label: "Show all", onClick: () => setFilter("all") };
  const noMatch = `No match for “${term}”.`;
  const stats = [
    { label: "To dispense", hint: "prescription ready", value: counts.toDispense, icon: Pill },
    {
      label: "Stock warnings",
      hint: "low or out of stock",
      value: counts.stockWarnings,
      icon: TriangleAlert,
      tone: "report",
    },
    {
      label: "Dispensed here",
      hint: "handed over at this counter",
      value: counts.dispensed,
      icon: PackageCheck,
      tone: "done",
    },
    {
      label: "Closed elsewhere",
      hint: "no pharmacy record",
      value: counts.closedElsewhere ?? 0,
      icon: DoorOpen,
      tone: "rest",
    },
  ];

  // The pane follows the live queue rather than a copy of it, so a card that
  // moves out of "to dispense" while it is open does not go stale.
  const openCard = useMemo(
    () => [...toDispense, ...dispensed].find((c) => c.visitId === openVisitId) || null,
    [toDispense, dispensed, openVisitId],
  );

  const closePane = useCallback(() => setOpenVisitId(null), []);

  return (
    <div className="gf gf--ph rx-room ph-room">
      <StationNotice station="pharmacy" />
      <StationBar
        icon={<Ico as={Pill} size={16} />}
        title="Pharmacy Station"
        sub={longDay(date || today)}
        showStations={!stationsHidden}
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label={`Search pharmacy patients ${onDay(date)}`}
              placeholder="Search name, file no or phone"
              alwaysOpen
            />
            <StationDateFilter date={date} today={today} onDate={setDate} inline />
          </>
        }
      >
        {canReceiveGoods && (
          <Link className="station-bar-btn" to="/pharmacy/purchases">
            Goods receive
          </Link>
        )}
      </StationBar>

      <StationPastDayBanner date={date} onToday={() => setDate("")} />
      <div className="scroll">
        <div className="inner lab-queue">
          <p className="rx-flow">
            <Ico as={Info} size={15} />
            <span>
              The doctor finalizes, the patient appears here, you dispense each medicine and read
              the counselling note, then <strong>Mark all dispensed</strong> closes the visit.
            </span>
          </p>

          {isLoading && (
            <div className="lab-stage rx-loading">
              <LoadingRows page label="Loading the pharmacy queue" rows={6} />
            </div>
          )}

          {isError && !data && (
            <div role="alert">
              <LabEmpty
                icon={TriangleAlert}
                title="Unable to load the pharmacy queue"
                action={{ label: "Try again", onClick: () => refetch() }}
              >
                {errorText(error)}
              </LabEmpty>
            </div>
          )}

          {!!data && (
            <>
              <dl className="ph-stats">
                {stats.map((stat) => (
                  <div className="ph-stat" data-tone={stat.tone} key={stat.label}>
                    <dt>
                      <span className="lab-stage__icon">
                        <Ico as={stat.icon} size={16} />
                      </span>
                      <span>
                        {stat.label}
                        <small>{stat.hint}</small>
                      </span>
                    </dt>
                    <dd>{stat.value}</dd>
                  </div>
                ))}
              </dl>

              {searching && (
                <div className="ph-search-state" role="status">
                  {isFetching
                    ? "Searching…"
                    : visibleTotal
                      ? `${visibleTotal} matching “${term}”`
                      : `Nobody ${onDay(date)} matches “${term}”.`}
                </div>
              )}

              <div
                className="sq-filters sq-filters--page"
                role="group"
                aria-label="Filter the pharmacy queue"
              >
                {[{ key: "all", label: "All" }, ...PHARMACY_FILTERS]
                  .filter((f) => f.key === "all" || filterCounts[f.key] || filter === f.key)
                  .map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      className={filter === f.key ? "on" : ""}
                      aria-pressed={filter === f.key}
                      onClick={() => setFilter(filter === f.key ? "all" : f.key)}
                    >
                      {f.label}
                      <span className="sq-fcount">
                        {f.key === "all" ? visibleTotal : filterCounts[f.key]}
                      </span>
                    </button>
                  ))}
              </div>

              <div
                className={`ph-split${filter === "all" ? "" : " is-one"}`}
                style={{ "--ph-done": `${doneWidth}px` }}
              >
                {showLeft && (
                  <div className="ph-col">
                    {shows("toDispense") && (
                      <LabSection
                        icon={Pill}
                        tone="waiting"
                        title="To dispense"
                        detail="Prescription finalized by the doctor"
                        count={toDispense.length}
                      >
                        {!toDispense.length && (
                          <LabEmpty
                            icon={searching ? Search : Pill}
                            title={
                              searching ? noMatch : "Nobody waiting on a finalized prescription."
                            }
                            action={showAll}
                          />
                        )}
                        {toDispense.map((card) => (
                          <QueueCard
                            key={card.visitId}
                            card={card}
                            now={now}
                            onOpen={(c) => setOpenVisitId(c.visitId)}
                          />
                        ))}
                      </LabSection>
                    )}
                    {shows("onFloor") && (onFloor.length > 0 || filter === "onFloor") && (
                      <LabSection
                        icon={HeartPulse}
                        tone="report"
                        title="Prescribed on HealthRay"
                        detail={`${plural(
                          onFloor.reduce((n, r) => n + r.medicines, 0),
                          "medicine",
                        )} owed`}
                        count={onFloor.length}
                        action={
                          <InfoTip label="prescribed on HealthRay">
                            Still in the building, with no Gini Flow prescription to close. Nothing
                            is recorded as collected yet.
                          </InfoTip>
                        }
                      >
                        {!onFloor.length && (
                          <LabEmpty
                            icon={searching ? Search : HeartPulse}
                            title={searching ? noMatch : "Nobody in this group."}
                            action={showAll}
                          />
                        )}
                        {onFloor.map((r) => (
                          <HandoverRow key={r.patientId} row={r} onOpen={setHandoverOf} />
                        ))}
                      </LabSection>
                    )}
                  </div>
                )}

                {filter === "all" && (
                  <ListResizer
                    width={doneWidth}
                    limits={DONE_WIDTH}
                    onChange={setDoneWidth}
                    label="Resize the done panel"
                    panelAfter
                  />
                )}

                {showRight && (
                  <div className="ph-col">
                    {shows("dispensed") && (
                      <LabSection
                        icon={CircleCheck}
                        tone="done"
                        title={date ? "Done that day" : "Done today"}
                        count={filterCounts.dispensed}
                        open={doneExpanded}
                        onToggle={() => setDoneOpen((v) => !v)}
                        className="ph-record"
                      >
                        {!dispensed.length && (
                          <LabEmpty
                            icon={searching ? Search : CircleCheck}
                            title={searching ? noMatch : `Nothing dispensed ${onDay(date)}.`}
                            action={showAll}
                          />
                        )}
                        {dispensed.map((card) => (
                          <QueueCard
                            key={card.visitId}
                            card={card}
                            now={now}
                            done
                            onOpen={(c) => setOpenVisitId(c.visitId)}
                          />
                        ))}
                      </LabSection>
                    )}
                    {shows("gone") && (gone.length > 0 || filter === "gone") && (
                      <LabSection
                        icon={DoorOpen}
                        tone="report"
                        title="Left with medicines unrecorded"
                        count={gone.length}
                        open={goneExpanded}
                        onToggle={() => setGoneOpen((v) => !v)}
                        className="ph-record"
                        action={
                          <InfoTip label="left with medicines unrecorded">
                            Prescribed on HealthRay,{" "}
                            {plural(
                              gone.reduce((n, r) => n + r.medicines, 0),
                              "medicine",
                            )}
                            . Nothing was recorded as collected before they left.
                          </InfoTip>
                        }
                      >
                        {!gone.length && (
                          <LabEmpty
                            icon={searching ? Search : DoorOpen}
                            title={searching ? noMatch : "Nobody in this group."}
                            action={showAll}
                          />
                        )}
                        {gone.map((r) => (
                          <HandoverRow key={r.patientId} row={r} onOpen={setHandoverOf} />
                        ))}
                      </LabSection>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      {openCard && (
        <PharmacyPane visitId={openCard.visitId} onClose={closePane} onToast={showToast} />
      )}

      {handoverOf && (
        <HandoverPane
          patientId={handoverOf.patientId}
          onClose={() => setHandoverOf(null)}
          onToast={showToast}
        />
      )}

      {toast && (
        <div className="toast show" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
