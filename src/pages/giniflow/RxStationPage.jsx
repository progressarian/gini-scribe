import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  useRxQueue,
  useHandOverEchoReport,
  useRxPatient,
  useStartRxExplain,
  useMarkRxExplained,
  useReturnRxToQueue,
  medicineCardHref,
  printRxHref,
  useReissueRx,
  useEndVisit,
} from "../../queries/hooks/useGiniflowRx";
import { useGiniflowLive } from "../../queries/hooks/useGiniflowLive";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../shared/permissions.js";
import {
  Activity,
  ArrowLeft,
  Check,
  CircleCheck,
  ClipboardList,
  Clock,
  Download,
  Handshake,
  HeartPulse,
  Hospital,
  Hourglass,
  Info,
  LogOut,
  MessageCircle,
  Pencil,
  Printer,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  TriangleAlert,
  Undo2,
  UserCheck,
} from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import StationBar from "../../components/giniflow/StationBar";
import SearchBox from "../../components/ui/SearchBox";
import useDismiss from "../../components/giniflow/lab/useDismiss";
import StationNotice from "../../components/giniflow/StationNotice";
import PdfViewerModal, { printPdf } from "../../components/visit/PdfViewerModal";
import RxFollowupDialog from "../../components/giniflow/RxFollowupDialog";
import RxFollowupAllDialog from "../../components/giniflow/RxFollowupAllDialog";
import {
  RX_FOLLOWUP_LABEL,
  RX_FOLLOWUP_RESOLVES,
  RX_NOT_TAKEN_REASON_LABEL,
} from "../../../shared/rxFollowups.js";
import { isValidMobile, toLocal10 } from "../../../shared/phone.js";
import "../../styles/giniflow-station.css";
import StationDateFilter, {
  StationPastDayBanner,
  onDay,
} from "../../components/giniflow/StationDateFilter";
import useStationDate from "../../hooks/useStationDate";
import RecentConsultChip from "../../components/giniflow/RecentConsultChip";
import MedicineGroup from "../../components/giniflow/MedicineGroup";
import DoctorPrescription from "../../components/giniflow/DoctorPrescription";
import RxVisitDates from "../../components/giniflow/RxVisitDates";
import LabSection, { LabEmpty } from "../../components/giniflow/lab/LabSection";
import Tag, { Avatar } from "../../components/giniflow/StationTag";
import LoadingRows from "../../components/giniflow/LoadingRows";
import InfoTip from "../../components/ui/InfoTip";
import ListResizer, { useListWidth } from "../../components/ui/ListResizer";
import "../../components/giniflow/lab/labRoom.css";
import "./RxStationPage.css";
import { doctorLabel } from "../../../shared/labOnly.js";

const QUEUE_WIDTH = { min: 320, max: 720, initial: 440, key: "giniflow.rx.queueWidth" };
const DONE_WIDTH = { min: 320, max: 720, initial: 420, key: "giniflow.rx.doneWidth" };

const RESOLVE_ACTIONS = [...RX_FOLLOWUP_RESOLVES, "note"];

const DOCUMENT_TIMEOUT_MS = 60000;

const shiftDay = (day, by) => {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + by);
  return d.toLocaleDateString("en-CA");
};

const visitLabel = (visitDate, today) => {
  if (!visitDate) return "";
  if (visitDate === today) return "Today";
  if (today && visitDate === shiftDay(today, -1)) return "Yesterday";
  return new Date(`${visitDate}T00:00:00`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
};

const clock = (iso) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });

const whatsappHref = (phone, name) => {
  const local = toLocal10(phone);
  if (!isValidMobile(local)) return null;
  const text = encodeURIComponent(
    `Namaste ${name || ""}, this is Gini Advanced Care Hospital. Sharing your prescription from your visit.`,
  );
  return `https://wa.me/91${local}?text=${text}`;
};

const notesWaitText = (wait) =>
  wait.unreadable
    ? "Today's HealthRay notes couldn't be read — showing the HealthRay prescription"
    : wait.healthrayRxId
      ? "Today's HealthRay notes not read yet — showing the HealthRay prescription"
      : `Waiting for today's HealthRay notes${wait.since ? ` — since ${clock(wait.since)}` : ""}`;

function NotesWait({ wait }) {
  if (!wait) return null;
  return (
    <div className="rx-notes-wait" role="status">
      <Ico as={wait.unreadable ? TriangleAlert : Hourglass} size={13} />
      <span>{notesWaitText(wait)}</span>
    </div>
  );
}

function ExplainedBadge({ explained, online }) {
  if (!explained && online)
    return (
      <Tag tone="ink" icon={Smartphone}>
        Online visit
      </Tag>
    );
  return explained ? (
    <Tag tone="grn" icon={Check}>
      Explained
    </Tag>
  ) : (
    <Tag tone="amb" icon={TriangleAlert}>
      Not explained
    </Tag>
  );
}

function ExplainedBy({ mark }) {
  if (!mark) return null;
  return (
    <span className="si-meta">
      {mark.name ? `Explained by ${mark.name}` : "Staff name not recorded"} · {clock(mark.at)}
    </span>
  );
}

function RxUpdatedBadge({ amendedAt, afterExplained }) {
  if (!amendedAt) return null;
  const at = new Date(amendedAt).toLocaleTimeString("en-IN", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
  return afterExplained ? (
    <Tag tone="amb" icon={TriangleAlert}>
      Prescription updated {at} — explain the changes
    </Tag>
  ) : (
    <Tag tone="ink" icon={Pencil}>
      Prescription updated {at}
    </Tag>
  );
}

const toneClass = (colour) =>
  colour === "red" ? "si-tmr-r" : colour === "amber" ? "si-tmr-a" : "si-tmr-g";

function CoordinatorBadge({ hold }) {
  if (!hold?.waiting) return null;
  return (
    <Tag tone="amb" icon={Handshake}>
      With Care Coordinator{hold.minutes != null ? ` · ${hold.minutes}m` : ""}
    </Tag>
  );
}

const notReadyText = (row) =>
  row.notesWait
    ? notesWaitText(row.notesWait)
    : row.rxStale
      ? "Prescription changed since the copy was made — open them and re-issue it"
      : "Prescription still being prepared";

function QueueRow({ row, active, onPick }) {
  const held = !!row.coordinator?.blocking;
  const showTags = row.coordinator?.waiting || row.amendedAt || row.testsPending > 0;
  return (
    <button
      type="button"
      className={`rxq-row rxq-row--btn${active ? " is-active" : ""}${held ? " is-held" : ""}`}
      disabled={held}
      aria-current={active ? "true" : undefined}
      title={
        held ? "Waiting for the Care Coordinator — opens once they send the patient on" : undefined
      }
      onClick={() => onPick(row.visitId)}
    >
      <Avatar name={row.name} />
      <span className="rxq-row__body">
        <span className="si-name">
          {row.name} <RecentConsultChip recent={row.recentConsult} />
        </span>
        <span className="si-meta">
          {[
            `${row.age ?? ""}${(row.sex || "")[0] || ""}`,
            row.fileNo || "—",
            `${row.medicineCount} medicine${row.medicineCount === 1 ? "" : "s"}`,
            doctorLabel(row.doctorName),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {(showTags || row.rxFromHealthray) && (
          <span className="rxq-row__tags">
            {row.coordinator?.waiting && <CoordinatorBadge hold={row.coordinator} />}
            <RxUpdatedBadge amendedAt={row.amendedAt} afterExplained={row.amendedAfterExplained} />
            {row.testsPending > 0 && (
              <Tag tone="amb" icon={Hourglass}>
                Tests pending
              </Tag>
            )}
            {row.rxFromHealthray && <span className="badge b-ink">HealthRay Rx</span>}
          </span>
        )}
        {!row.canPrint && (
          <span className={`rxq-row__note${row.notesWait || row.rxStale ? " is-warn" : ""}`}>
            {notReadyText(row)}
          </span>
        )}
      </span>
      <span className="rxq-row__wait">
        <span
          className={`si-tmr ${toneClass(row.colour)}`}
          title={`${row.statusLabel} · ${row.minutes ?? 0} min`}
        >
          <Ico as={Clock} size={12} /> {row.minutes ?? 0}m
        </span>
      </span>
    </button>
  );
}

const printKey = (visitId, kind, doctor) => [visitId, kind, doctor].filter(Boolean).join(":");

function RowDocuments({ row, printing, onPrint, onDownload }) {
  const copies = row.prescriptions?.length
    ? row.prescriptions.filter((p) => p.canPrint)
    : row.canPrint
      ? [{ side: undefined, doctorName: "" }]
      : [];
  return copies.map(({ side, doctorName }) => {
    const of = doctorName ? ` — ${doctorLabel(doctorName)}` : "";
    const name = doctorName ? `${row.name} (${doctorLabel(doctorName)})` : row.name;
    return (
      <Fragment key={side || "rx"}>
        <button
          type="button"
          className="st-btn"
          aria-label={`Print ${row.name}'s prescription${of}`}
          disabled={!!printing}
          onClick={() => onPrint(row.visitId, name, "rx", side)}
        >
          <Ico as={Printer} />
          {printing === printKey(row.visitId, "rx", side) ? "Preparing…" : `Print${of}`}
        </button>
        {onDownload && (
          <button
            type="button"
            className="st-btn"
            aria-label={`Download ${row.name}'s prescription${of}`}
            disabled={!!printing}
            onClick={() => onDownload(row.visitId, name, side)}
          >
            <Ico as={Download} />
            {printing === printKey(row.visitId, "download", side) ? "Preparing…" : `Download${of}`}
          </button>
        )}
      </Fragment>
    );
  });
}

function Pane({
  visitId,
  readOnly,
  canEndVisit,
  onEndVisit,
  onClose,
  onReturn,
  onExplained,
  onView,
  onPrint,
  printing,
  onReissue,
  onFollowup,
  listed,
  today,
  reissuing,
  returning,
  busy,
  onToast,
}) {
  const { data, isLoading, isError, refetch } = useRxPatient(visitId);
  const paneRef = useRef(null);
  useDismiss(!!visitId, onClose, paneRef);
  const heldByCoordinator = !!data?.coordinator?.blocking;
  const followupPatient = data && {
    visitId,
    name: data.name,
    fileNo: data.fileNo,
    phone: data.phone,
    doctorName: data.doctorName,
    visitLabel: visitLabel(data.visitDate, today),
  };
  const wa = data && whatsappHref(data.phone, data.name);
  const prescriptions = data?.prescriptions || [];
  const twoDoctors = prescriptions.length > 0;
  if (!visitId) return null;

  return (
    <div className="detail-overlay">
      <div
        className="detail-pane"
        ref={paneRef}
        role="dialog"
        aria-label="Explain the prescription"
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
                  {[
                    `${data.age ?? ""}${(data.sex || "")[0] || ""}`,
                    data.fileNo || "—",
                    doctorLabel(data.doctorName),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
            </div>
            {readOnly && data && <ExplainedBadge explained={data.explained} online={data.online} />}
            {!readOnly && data?.status === "with_rx" && (
              <button
                type="button"
                className="rbtn rx-pane__return"
                disabled={returning}
                title="Opening a patient puts them at the desk — this puts them back in the queue"
                onClick={() => onReturn(visitId)}
              >
                <Ico as={Undo2} /> {returning ? "Returning…" : "Not this patient"}
              </button>
            )}
          </div>
          {data?.needsAdmission && (
            <div className="dp-hint is-alert" role="alert">
              <Ico as={Hospital} /> <strong>Needs admission</strong> — the doctor has advised
              admission. Tell the patient and help them with the admission desk.
            </div>
          )}
          {data?.coordinator?.waiting && (
            <div className="dp-hint" role="status">
              <CoordinatorBadge hold={data.coordinator} />{" "}
              {data.coordinator.blocking
                ? "Referred — the Care Coordinator sees them first. Explain the prescription once the coordinator sends them on."
                : "Referred — send the patient to the Care Coordinator as well."}
            </div>
          )}
          {data?.rxFromHealthray && (
            <div className="dp-hint">
              Written in HealthRay, not here — the copy below is the doctor's own document. It
              cannot be re-issued from this station.
            </div>
          )}
          {data?.notesWait && <NotesWait wait={data.notesWait} />}
          {twoDoctors && (
            <div className="dp-hint" role="status">
              <strong>Two doctors saw this patient</strong> — explain and print each doctor&apos;s
              prescription below.
            </div>
          )}
          {!twoDoctors && (
            <div className="dp-acts rx-pane__acts">
              {data?.canPrint ? (
                <>
                  <button
                    type="button"
                    className="st-btn"
                    onClick={() => onView(visitId, data.name, data.rxFromHealthray)}
                  >
                    {data.rxFromHealthray
                      ? "View HealthRay Rx"
                      : data.rxDraft
                        ? "View draft"
                        : "View prescription"}
                  </button>
                  <button
                    type="button"
                    className="st-btn st-btn-grn"
                    disabled={!!printing}
                    onClick={() => onPrint(visitId, data.name, "rx")}
                  >
                    <Ico as={Printer} />
                    {printing === `${visitId}:rx`
                      ? "Preparing…"
                      : data.rxFromHealthray
                        ? "Print HealthRay Rx"
                        : data.rxDraft
                          ? "Print draft"
                          : "Print prescription"}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="st-btn"
                  disabled={!data || reissuing}
                  title={
                    data?.rxStale
                      ? "The prescription changed after this copy was made — re-issue it"
                      : "No printable copy yet — build one from the consultation"
                  }
                  onClick={() => onReissue(visitId)}
                >
                  <Ico as={reissuing || data?.rxStale ? RefreshCw : Printer} />
                  {reissuing
                    ? "Working…"
                    : data?.rxStale
                      ? "Re-issue prescription"
                      : "Generate prescription"}
                </button>
              )}
              {data && (
                <>
                  <button
                    type="button"
                    className="st-btn"
                    disabled={!data.card?.counts?.total}
                    title={
                      data.card?.counts?.total
                        ? "The patient's medicines by time of day, to take home with the prescription"
                        : "No medicines on the card"
                    }
                    onClick={() => onView(visitId, data.name, false, "card")}
                  >
                    View medicine card
                  </button>
                  <button
                    type="button"
                    className="st-btn"
                    disabled={!data.card?.counts?.total || !!printing}
                    title={data.card?.counts?.total ? undefined : "No medicines on the card"}
                    onClick={() => onPrint(visitId, data.name, "card")}
                  >
                    <Ico as={Printer} />
                    {printing === `${visitId}:card` ? "Preparing…" : "Print medicine card"}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="dp-scroll">
          <div className="dp-inner">
            {isLoading && <LoadingRows label="Loading the prescription" rows={5} />}

            {isError && !data && (
              <div role="alert">
                <LabEmpty
                  icon={TriangleAlert}
                  title="Unable to load this prescription"
                  action={{ label: "Try again", onClick: () => refetch() }}
                >
                  Please try again. If the problem continues, contact an administrator.
                </LabEmpty>
              </div>
            )}

            {((readOnly && data?.explainedBy) || data?.amendedAt) && (
              <div className="dp-sec rx-pane__record">
                {readOnly && <ExplainedBy mark={data.explainedBy} />}
                <RxUpdatedBadge
                  amendedAt={data.amendedAt}
                  afterExplained={data.amendedAfterExplained}
                />
              </div>
            )}

            {prescriptions.map((prescription) => (
              <DoctorPrescription
                key={prescription.side}
                prescription={prescription}
                visitId={visitId}
                fromDate={data.visitDate}
                readOnly={readOnly}
                printing={
                  printing?.startsWith(`${visitId}:`)
                    ? printing.slice(visitId.length + 1)
                    : printing
                }
                reissuing={reissuing}
                onView={(p, kind) =>
                  onView(
                    visitId,
                    `${data.name} (${doctorLabel(p.doctorName)})`,
                    p.rxFromHealthray,
                    kind,
                    p.side,
                  )
                }
                onPrint={(p, kind) =>
                  onPrint(visitId, `${data.name} (${doctorLabel(p.doctorName)})`, kind, p.side)
                }
                onReissue={(p) => onReissue(visitId, p.side)}
                onToast={onToast}
              />
            ))}

            {data?.counselling?.hasChanges && (
              <div className="dp-sec">
                <div className="dp-sec-title">Read this to the patient</div>
                <p className="dp-hint">{data.counselling.hindi}</p>
                <p className="dp-hint">{data.counselling.english}</p>
              </div>
            )}

            {data && !twoDoctors && (
              <RxVisitDates
                key={visitId}
                visitId={visitId}
                fromDate={data.visitDate}
                dates={data.visitDates}
                readOnly={readOnly}
                onToast={onToast}
              />
            )}

            {!twoDoctors && data?.card?.groups?.length > 0 && (
              <div className="dp-sec">
                <div className="dp-sec-title">Medicine card</div>
                <div className="dp-hint">
                  The full card, including medicines from outside Gini — the patient takes those
                  too.
                </div>
                {data.card.groups.map((g) => (
                  <MedicineGroup group={g} key={g.key || g.label} />
                ))}
              </div>
            )}

            {data?.stopped?.length > 0 && (
              <div className="dp-sec">
                <div className="dp-sec-title">Stopped today</div>
                {data.stopped.map((m) => (
                  <div className="test-row" key={m.medicationId || m.name}>
                    <div className="tr-name">{m.name}</div>
                  </div>
                ))}
              </div>
            )}

            {data?.followups?.length > 0 && (
              <div className="dp-sec">
                <div className="dp-sec-title">Prescription follow-up</div>
                {data.followups.map((f) => (
                  <div className="test-row" key={f.id}>
                    <div className="tr-name">
                      {RX_FOLLOWUP_LABEL[f.action] || f.action}
                      <div className="pc-meta">{f.remark}</div>
                    </div>
                    <div className="tr-status">
                      <span className="pc-meta">
                        {f.by || "—"} · {clock(f.at)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="dp-sec">
              <div className="dp-sec-title">What this station can and cannot do</div>
              <div className="dp-hint">
                Explaining only. The prescription cannot be edited here — a correction goes back to
                the consultant as an addendum — and medicines are handed over at the pharmacy, not
                here.
              </div>
            </div>
          </div>
        </div>

        {readOnly && data && (
          <div className="dp-foot">
            {wa && (
              <a className="st-btn" href={wa} target="_blank" rel="noopener noreferrer">
                <Ico as={MessageCircle} /> Open WhatsApp
              </a>
            )}
            {listed ? (
              <button
                type="button"
                className="st-btn st-btn-grn"
                onClick={() => onFollowup(followupPatient, RESOLVE_ACTIONS)}
              >
                <Ico as={Check} /> Mark done / remark
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="st-btn"
                  onClick={() => onFollowup(followupPatient, ["not_taken"])}
                  title="The patient left without the prescription — keep them in Prescription not given"
                >
                  <Ico as={TriangleAlert} /> Not taken
                </button>
                <button
                  type="button"
                  className="st-btn"
                  onClick={() => onFollowup(followupPatient, ["note"])}
                >
                  Add remark
                </button>
              </>
            )}
          </div>
        )}

        {!readOnly && !heldByCoordinator && (
          <div className="dp-foot">
            <button
              type="button"
              className="st-btn st-btn-grn"
              disabled={busy || !data || data.status === "pharmacy_pending"}
              onClick={() => onExplained(visitId)}
            >
              <Ico as={Check} /> Explained — send to pharmacy
            </button>
            {canEndVisit && (
              <button
                type="button"
                className="st-btn"
                disabled={busy || !data}
                onClick={() => onEndVisit(visitId, data?.name)}
                title="The patient has taken the prescription and gone"
              >
                <Ico as={LogOut} /> Explained — patient leaving
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function RxStationPage() {
  const [openId, setOpenId] = useState(null);
  const [openReadOnly, setOpenReadOnly] = useState(false);
  const closePane = useCallback(() => setOpenId(null), []);
  const [printing, setPrinting] = useState(null);
  const printFrame = useRef(null);
  const printUrl = useRef(null);
  useEffect(
    () => () => {
      printFrame.current?.remove();
      if (printUrl.current) URL.revokeObjectURL(printUrl.current);
    },
    [],
  );
  const [toast, setToast] = useState("");
  const [viewing, setViewing] = useState(null);
  const [followup, setFollowup] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(t);
  }, [search]);

  const { date, setDate, today } = useStationDate();
  const { data, isLoading, isError, refetch } = useRxQueue(date, debounced);
  useGiniflowLive({ date: data?.date });
  const start = useStartRxExplain();
  const explained = useMarkRxExplained();
  const returnToQueue = useReturnRxToQueue();
  const reissue = useReissueRx();
  const handOver = useHandOverEchoReport();

  const onReissue = (visitId, doctor) =>
    reissue.mutate(
      { visitId, doctor },
      {
        onSuccess: () => setToast("Prescription ready — it is current now"),
        onError: (e) => setToast(e?.response?.data?.error || "Could not build the prescription"),
      },
    );

  const [queueWidth, setQueueWidth] = useListWidth(QUEUE_WIDTH);
  const [doneWidth, setDoneWidth] = useListWidth(DONE_WIDTH);
  const searching = debounced.trim();

  const atDesk = data?.atDesk || [];
  const waiting = data?.waiting || [];
  const done = data?.explained || [];
  const handovers = data?.echoHandovers || [];
  const notTaken = data?.notTaken || [];
  const followupFor = (r) => ({
    visitId: r.visitId,
    name: r.name,
    fileNo: r.fileNo,
    phone: r.phone,
    doctorName: r.doctorName,
    visitLabel: visitLabel(r.visitDate, today),
  });

  const onHandOver = (row) =>
    handOver.mutate(
      { visitId: row.visitId },
      {
        onSuccess: () => {
          setToast(
            `Echo report handed over — ${row.name} goes to vitals, then ${doctorLabel(row.doctorName) || "their doctor"}`,
          );
          setTimeout(() => setToast(""), 3500);
        },
        onError: (e) => setToast(e?.response?.data?.error || "Could not hand over the report"),
      },
    );

  const fetchDocument = async (visitId, kind, verb, doctor) => {
    const what = kind === "card" ? "medicine card" : "prescription";
    const hrefOf = kind === "card" ? medicineCardHref : printRxHref;
    try {
      const res = await fetch(hrefOf(visitId, doctor), {
        signal: AbortSignal.timeout(DOCUMENT_TIMEOUT_MS),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setToast(body.error || `Could not ${verb} the ${what}`);
        return null;
      }
      return await res.blob();
    } catch (e) {
      setToast(
        e?.name === "TimeoutError"
          ? `The ${what} is taking too long — try again`
          : `Could not reach the server to ${verb} the ${what} — try again`,
      );
      return null;
    }
  };

  const onPrint = async (visitId, name, kind, doctor) => {
    if (printing) return;
    const label = `${kind === "card" ? "Medicine card" : "Prescription"} — ${name || "patient"}`;
    setPrinting(printKey(visitId, kind, doctor));
    try {
      const blob = await fetchDocument(visitId, kind, "print", doctor);
      if (!blob) return;
      if (printUrl.current) URL.revokeObjectURL(printUrl.current);
      printUrl.current = URL.createObjectURL(blob);
      printFrame.current = printPdf(printUrl.current, label, printFrame.current);
    } finally {
      setPrinting(null);
    }
  };

  const onDownload = async (visitId, name, doctor) => {
    if (printing) return;
    setPrinting(printKey(visitId, "download", doctor));
    try {
      const blob = await fetchDocument(visitId, "rx", "download", doctor);
      if (!blob) return;
      const extension = blob.type.startsWith("image/") ? blob.type.split("/")[1] : "pdf";
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = `Prescription — ${name || "patient"}.${extension}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } finally {
      setPrinting(null);
    }
  };

  const openExplained = (visitId) => {
    setOpenReadOnly(true);
    setOpenId(visitId);
  };

  const pick = (visitId) => {
    const held = waiting.find((r) => r.visitId === visitId)?.coordinator?.blocking;
    setOpenReadOnly(!!held);
    setOpenId(visitId);
    if (held) return;
    if (!atDesk.some((r) => r.visitId === visitId)) {
      start.mutate(
        { visitId },
        {
          onError: (e) => {
            setOpenReadOnly(true);
            setToast(e?.response?.data?.error || "Could not call this patient to the desk");
          },
        },
      );
    }
  };

  const onReturn = (visitId) =>
    returnToQueue.mutate(
      { visitId },
      {
        onSuccess: () => {
          setOpenId(null);
          setToast("Put back in the queue — nothing was recorded");
          setTimeout(() => setToast(""), 3500);
        },
        onError: (e) => setToast(e?.response?.data?.error || "Could not return them to the queue"),
      },
    );

  // The counter ends the visit; a station that cannot see the patient leave
  // cannot honestly say they have.
  const canEndVisit = hasCapability(
    useAuthStore((st) => st.currentDoctor),
    CAP.GINIFLOW_END_VISIT,
  );
  const endVisit = useEndVisit("rx");
  const onEndVisit = (visitId, name) =>
    endVisit.mutate(
      { visitId },
      {
        onSuccess: (r) =>
          setToast(
            r.unchanged
              ? `${name || "That patient"}'s visit was already closed`
              : `${name || "Patient"} — visit closed`,
          ),
        onError: (e) => setToast(e?.response?.data?.error || "Could not close that visit"),
      },
    );

  const onExplained = (visitId) => {
    explained.mutate(
      { visitId },
      {
        onSuccess: () => {
          setOpenId(null);
          setToast("Explained — the patient is on their way to the pharmacy");
          setTimeout(() => setToast(""), 3500);
        },
        onError: (e) => setToast(e?.response?.data?.error || "Could not record that"),
      },
    );
  };

  return (
    <div className="gf rx-room">
      <StationNotice station="rx" />
      <StationBar
        icon={<Ico as={ClipboardList} size={16} />}
        title="Prescription Explain"
        sub={
          data
            ? `${atDesk.length} at the desk · ${waiting.length} waiting · ${notTaken.length} not given · ${done.length} done`
            : isError
              ? "Queue not loaded"
              : "Loading the queue…"
        }
        tools={
          <>
            <SearchBox
              value={search}
              onChange={setSearch}
              label={`Search the Prescription Explain queue ${onDay(date)}`}
              placeholder="Search name, file no, doctor, medicine…"
              alwaysOpen
            />
            <StationDateFilter date={date} today={today} onDate={setDate} inline />
          </>
        }
      />

      <StationPastDayBanner date={date} onToday={() => setDate("")} />
      <div className="scroll scroll--fill">
        <div className="inner inner--full lab-queue">
          <p className="rx-flow">
            <Ico as={Info} size={15} />
            <span>
              The consultant finalises, the patient arrives here, you explain the medicines and hand
              over the printed prescription, then they collect from the pharmacy.
            </span>
          </p>

          {isLoading && (
            <div className="lab-stage rx-loading">
              <LoadingRows page label="Loading the prescription queue" rows={6} />
            </div>
          )}

          {isError && !data && (
            <div role="alert">
              <LabEmpty
                icon={TriangleAlert}
                title="Unable to load the prescription queue"
                action={{ label: "Try again", onClick: () => refetch() }}
              >
                Please try again. If the problem continues, contact an administrator.
              </LabEmpty>
            </div>
          )}

          {!!data && (
            <div
              className="ar-split rx-split"
              style={{ "--rx-queue": `${queueWidth}px`, "--rx-done": `${doneWidth}px` }}
            >
              <div className="ar-col rx-col">
                {handovers.length > 0 && (
                  <LabSection
                    icon={HeartPulse}
                    tone="report"
                    title="Echo reports to hand over"
                    count={handovers.length}
                    action={
                      <InfoTip label="echo reports to hand over">
                        Referred only for an echo — give them the report, then send them to vitals
                        and their doctor.
                      </InfoTip>
                    }
                  >
                    {handovers.map((r) => (
                      <div className="rxq-row rxq-row--stack" key={r.visitId}>
                        <Avatar name={r.name} />
                        <div className="rxq-row__body">
                          <div className="si-name">{r.name}</div>
                          <div className="si-meta">
                            {r.fileNo || "—"} · {r.echoTests.join(", ") || "Echo"} · then{" "}
                            {doctorLabel(r.doctorName) || "their doctor"}
                          </div>
                        </div>
                        <div className="rxq-row__acts">
                          <button
                            type="button"
                            className={`st-btn ${r.reportReady ? "st-btn-grn" : "st-btn-g"}`}
                            disabled={!r.reportReady || handOver.isPending}
                            aria-label={`Hand over the echo report to ${r.name}`}
                            onClick={() => onHandOver(r)}
                          >
                            {r.reportReady ? "Hand over report" : "Waiting for echo report"}
                          </button>
                        </div>
                      </div>
                    ))}
                  </LabSection>
                )}

                <LabSection
                  icon={UserCheck}
                  tone="desk"
                  title="At the desk"
                  count={atDesk.length}
                  className="rx-desk"
                >
                  {!atDesk.length && <p className="rx-none">Nobody at the desk.</p>}
                  {atDesk.map((r) => (
                    <QueueRow key={r.visitId} row={r} active={r.visitId === openId} onPick={pick} />
                  ))}
                </LabSection>

                <LabSection
                  icon={Hourglass}
                  tone="waiting"
                  title="Waiting"
                  detail={waiting.length > 1 ? "Longest wait first" : undefined}
                  count={waiting.length}
                >
                  {!waiting.length && (
                    <LabEmpty
                      icon={searching ? Search : Activity}
                      title={
                        searching ? `Nobody waiting matches “${searching}”.` : "Nobody waiting."
                      }
                    >
                      {searching || date
                        ? null
                        : "A patient appears when the consultant finalises their prescription."}
                    </LabEmpty>
                  )}
                  {waiting.map((r) => (
                    <QueueRow key={r.visitId} row={r} active={r.visitId === openId} onPick={pick} />
                  ))}
                </LabSection>
              </div>

              <ListResizer
                width={queueWidth}
                limits={QUEUE_WIDTH}
                onChange={setQueueWidth}
                label="Resize the waiting panel"
              />

              <LabSection
                icon={Send}
                tone="report"
                title="Prescription not given"
                count={notTaken.length}
                className="ar-col"
                action={
                  <>
                    <InfoTip label="prescriptions not given">
                      Left without their prescription. Send it on WhatsApp, then mark done — they
                      stay here until someone does.
                    </InfoTip>
                    {notTaken.length > 0 && (
                      <button
                        type="button"
                        className="lab-stage__action"
                        onClick={() => setMarkingAll(true)}
                      >
                        <Ico as={Check} size={13} /> Mark all done ({notTaken.length})
                      </button>
                    )}
                  </>
                }
              >
                {!notTaken.length && (
                  <LabEmpty
                    icon={searching ? Search : CircleCheck}
                    title={searching ? `No match for “${searching}”.` : "Nothing to send."}
                  />
                )}
                {notTaken.map((r) => {
                  const wa = whatsappHref(r.phone, r.name);
                  return (
                    <div className="rxq-row rxq-row--stack" key={r.visitId}>
                      <Avatar name={r.name} />
                      <div className="rxq-row__body">
                        <div className="si-name">{r.name}</div>
                        <div className="si-meta">
                          {r.fileNo || "—"} · {visitLabel(r.visitDate, today)}
                          {r.doctorName ? ` · ${doctorLabel(r.doctorName)}` : ""}
                          {r.phone ? ` · ${r.phone}` : " · no phone"}
                        </div>
                        <div className="rxq-row__tags">
                          <Tag tone="amb" icon={TriangleAlert}>
                            {RX_NOT_TAKEN_REASON_LABEL[r.reason]}
                          </Tag>
                        </div>
                        <ExplainedBy mark={r.explainedBy} />
                        <NotesWait wait={r.notesWait} />
                        {r.lastFollowup && (
                          <div className="rx-fu-last">
                            {RX_FOLLOWUP_LABEL[r.lastFollowup.action]}: {r.lastFollowup.remark} —{" "}
                            {r.lastFollowup.by || "—"}, {clock(r.lastFollowup.at)}
                          </div>
                        )}
                      </div>
                      <div className="rxq-row__acts">
                        <button
                          type="button"
                          className="st-btn st-btn-grn"
                          aria-label={`Mark ${r.name}'s prescription done or add a remark`}
                          onClick={() =>
                            setFollowup({ patient: followupFor(r), actions: RESOLVE_ACTIONS })
                          }
                        >
                          <Ico as={Check} /> Mark done
                        </button>
                        {wa && (
                          <a
                            className="st-btn"
                            href={wa}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open WhatsApp chat with ${r.name}`}
                          >
                            <Ico as={MessageCircle} /> WhatsApp
                          </a>
                        )}
                        <button
                          type="button"
                          className="st-btn"
                          aria-label={`Open ${r.name}'s prescription and medicine card`}
                          onClick={() => openExplained(r.visitId)}
                        >
                          Open
                        </button>
                        <RowDocuments
                          row={r}
                          printing={printing}
                          onPrint={onPrint}
                          onDownload={onDownload}
                        />
                      </div>
                    </div>
                  );
                })}
              </LabSection>

              <ListResizer
                width={doneWidth}
                limits={DONE_WIDTH}
                onChange={setDoneWidth}
                label="Resize the done panel"
                panelAfter
              />

              <LabSection
                icon={CircleCheck}
                tone="done"
                title={date ? "Done that day" : "Done today"}
                count={done.length}
                className="ar-col"
                action={
                  <InfoTip label="the done list">
                    Passed the desk or left. Not explained ones move to Prescription not given once
                    they leave.
                  </InfoTip>
                }
              >
                {!done.length && (
                  <LabEmpty
                    icon={searching ? Search : CircleCheck}
                    title={
                      searching ? `No match for “${searching}”.` : `Nobody done ${onDay(date)}.`
                    }
                  />
                )}
                {done.map((r) => (
                  <div className="rxq-row rxq-row--stack" key={r.visitId}>
                    <Avatar name={r.name} />
                    <div className="rxq-row__body">
                      <div className="si-name">{r.name}</div>
                      <div className="si-meta">
                        {r.fileNo || "—"} · {r.statusLabel}
                      </div>
                      <div className="rxq-row__tags">
                        <ExplainedBadge explained={r.explained} online={r.online} />
                        <RxUpdatedBadge
                          amendedAt={r.amendedAt}
                          afterExplained={r.amendedAfterExplained}
                        />
                        {r.rxFromHealthray && <span className="badge b-ink">HealthRay Rx</span>}
                      </div>
                      <ExplainedBy mark={r.explainedBy} />
                      <NotesWait wait={r.notesWait} />
                    </div>
                    <div className="rxq-row__acts">
                      <button
                        type="button"
                        className="st-btn"
                        aria-label={`Open ${r.name}'s prescription and medicine card`}
                        onClick={() => openExplained(r.visitId)}
                      >
                        Open
                      </button>
                      <RowDocuments row={r} printing={printing} onPrint={onPrint} />
                    </div>
                  </div>
                ))}
              </LabSection>
            </div>
          )}
        </div>
      </div>

      <Pane
        visitId={openId}
        readOnly={openReadOnly}
        onClose={closePane}
        onReturn={onReturn}
        onExplained={onExplained}
        canEndVisit={canEndVisit}
        onEndVisit={onEndVisit}
        onView={(visitId, name, fromHealthray, kind = "rx", doctor = null) =>
          setViewing({ visitId, name, fromHealthray, kind, doctor })
        }
        onPrint={onPrint}
        printing={printing}
        onFollowup={(patient, actions) => setFollowup({ patient, actions })}
        today={today}
        listed={notTaken.some((r) => r.visitId === openId)}
        onReissue={onReissue}
        reissuing={reissue.isPending}
        returning={returnToQueue.isPending}
        busy={explained.isPending}
        onToast={setToast}
      />

      {viewing && (
        <PdfViewerModal
          src={
            viewing.kind === "card"
              ? {
                  url: medicineCardHref(viewing.visitId, viewing.doctor),
                  mimeType: "application/pdf",
                  fileName: `Medicine card — ${viewing.name || "patient"}`,
                  title: `Medicine card — ${viewing.name || "patient"}`,
                }
              : {
                  url: printRxHref(viewing.visitId, viewing.doctor),
                  mimeType: "application/pdf",
                  fileName: `Prescription — ${viewing.name || "patient"}`,
                  title: `${viewing.fromHealthray ? "HealthRay prescription" : "Prescription"} — ${
                    viewing.name || "patient"
                  }`,
                }
          }
          printable
          onClose={() => setViewing(null)}
        />
      )}

      {followup && (
        <RxFollowupDialog
          patient={followup.patient}
          actions={followup.actions}
          onClose={() => setFollowup(null)}
          onDone={(message) => {
            setFollowup(null);
            setToast(message);
            setTimeout(() => setToast(""), 3500);
          }}
        />
      )}

      {markingAll && (
        <RxFollowupAllDialog
          rows={notTaken}
          labelOf={(r) => visitLabel(r.visitDate, today)}
          onClose={() => setMarkingAll(false)}
          onDone={(message) => {
            setMarkingAll(false);
            setToast(message);
            setTimeout(() => setToast(""), 3500);
          }}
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
