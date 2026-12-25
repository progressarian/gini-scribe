import { useId } from "react";
import {
  CalendarCheck2,
  ExternalLink,
  FileText,
  History,
  Hospital,
  ListChecks,
  Send,
  TriangleAlert,
  UserRound,
  X,
} from "lucide-react";
import { callColor } from "../../../shared/callStatuses.js";
import { FOLLOWUP_STATUS_LABEL, SOURCE_LABEL } from "../../../shared/careFollowups.js";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import BillDialogLayer from "../../components/billing/BillDialogLayer";
import { requestErrorOf } from "../../components/billing/format";
import useDialog from "../../components/billing/useDialog";
import Ico from "../../components/giniflow/Ico";
import LoadingRows from "../../components/giniflow/LoadingRows";
import { useCareFollowup } from "../../queries/hooks/useCareFollowups";
import { letterHref } from "../../queries/hooks/useGiniflowReferrals";
import useAuthStore from "../../stores/authStore";
import { AvailabilityBadge, PhoneLink, StatusBadge, StatusCell } from "./FollowupCells";
import { CALL_LABEL, dayText, whenText } from "./followupText";
import { doctorLabel } from "../../../shared/labOnly.js";

const ENTRY_TITLE = {
  call: "Call",
  auto: "Updated automatically",
  desk: "Referrals desk",
  booked: "Booked",
};

const deskSearchHref = (item) =>
  `/giniflow/station/referrals?q=${encodeURIComponent(item.patient.fileNo || item.patient.name)}`;

function Card({ icon, title, label = title, children }) {
  return (
    <section className="cfu-card" aria-label={label}>
      <h3 className="cfu-card__title">
        <Ico as={icon} size={14} /> {title}
      </h3>
      {children}
    </section>
  );
}

function Fact({ label, children }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

function DeskCard({ item }) {
  const doctor = useAuthStore((s) => s.currentDoctor);
  const { desk } = item;
  const canOpen = hasCapability(doctor, CAPABILITIES.GINIFLOW_REFERRALS);
  return (
    <Card icon={Send} title="Referrals desk">
      <dl className="cfu-facts">
        <Fact label="Desk status">{desk.statusLabel}</Fact>
        <Fact label="Urgency">{desk.urgencyLabel}</Fact>
        {desk.hospital ? <Fact label="Hospital">{desk.hospital}</Fact> : null}
        <Fact label="Letter">
          {desk.letterSentAt
            ? `Sent to ${desk.sentTo || "patient"} · ${whenText(desk.letterSentAt)}`
            : desk.hasLetter
              ? "Generated, not sent"
              : "Not generated yet"}
        </Fact>
        {desk.appointmentDate ? (
          <Fact label="Appointment">
            {dayText(desk.appointmentDate)}
            {desk.appointmentNote ? ` · ${desk.appointmentNote}` : ""}
          </Fact>
        ) : null}
      </dl>
      {canOpen ? (
        <div className="cfu-card__links">
          <a
            className="flow-btn flow-btn-ghost flow-btn-mini"
            href={letterHref(desk.referralId)}
            target="_blank"
            rel="noreferrer"
          >
            <FileText size={13} aria-hidden="true" /> Open letter
          </a>
          <a className="flow-btn flow-btn-ghost flow-btn-mini" href={deskSearchHref(item)}>
            <ExternalLink size={13} aria-hidden="true" /> Open on Referrals desk
          </a>
        </div>
      ) : null}
    </Card>
  );
}

function HistoryEntry({ entry }) {
  const isCall = entry.kind === "call";
  return (
    <li className={`cfu-tl__item cfu-tl__item--${entry.kind}`}>
      <span className="cfu-tl__dot" aria-hidden="true" />
      <div className="cfu-tl__head">
        <strong>{ENTRY_TITLE[entry.kind] ?? "Status changed"}</strong>
        <span className="cfu-tl__when">{whenText(entry.at)}</span>
      </div>
      <div className="cfu-tl__body">
        {isCall ? (
          <span className={`csel csel--${callColor(entry.callStatus)} cfu-tl__chip`}>
            {CALL_LABEL[entry.callStatus] || entry.callStatus}
          </span>
        ) : (
          <span>
            {entry.from ? `${FOLLOWUP_STATUS_LABEL[entry.from] || entry.from} → ` : ""}
            <strong>{FOLLOWUP_STATUS_LABEL[entry.to] || entry.to}</strong>
          </span>
        )}
        <span className="cfu-tl__by">by {entry.actor || "—"}</span>
      </div>
      {entry.note ? <p className="cfu-tl__note">{entry.note}</p> : null}
    </li>
  );
}

export default function FollowupDrawer({ id, onClose }) {
  const { data, isLoading, error, refetch } = useCareFollowup(id);
  const titleId = useId();
  const ref = useDialog(true, onClose);
  const pt = data?.patient;
  return (
    <BillDialogLayer>
      <div className="cfu-drawer-back" onClick={onClose} role="presentation">
        <aside
          ref={ref}
          className="cfu-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          onClick={(e) => e.stopPropagation()}
        >
          <header className="cfu-drawer__head">
            <span className="dreq-dialog__icon">
              <Ico as={History} size={18} />
            </span>
            <div className="cfu-drawer__who">
              <h2 id={titleId}>{pt ? pt.name : "Follow-up"}</h2>
              <p>Follow-up history</p>
            </div>
            <button
              type="button"
              className="cfu-drawer__close"
              aria-label="Close"
              onClick={onClose}
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>
          <div className="cfu-drawer__body">
            {isLoading && <LoadingRows label="Loading the history" rows={5} />}
            {error && (
              <div className="cfu-drawer__error" role="alert">
                <TriangleAlert size={16} aria-hidden="true" />
                <span>{requestErrorOf(error, "Could not load")}</span>
                <button
                  type="button"
                  className="flow-btn flow-btn-ghost flow-btn-mini"
                  onClick={() => refetch()}
                >
                  Try again
                </button>
              </div>
            )}
            {data && (
              <>
                <Card icon={UserRound} title="Patient" label="Patient details">
                  <p className="cfu-card__ids">
                    {[pt.fileNo || "No file no", pt.sex, pt.age ? `${pt.age} yrs` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  <div className="cfu-card__phones">
                    <PhoneLink phone={pt.phone} title={`Call ${pt.name}`} />
                    {pt.emergencyPhone ? (
                      <PhoneLink
                        phone={pt.emergencyPhone}
                        title="Call the emergency contact"
                        tag={pt.emergencyContact || "Emergency"}
                      />
                    ) : null}
                  </div>
                  <dl className="cfu-facts">
                    {pt.address ? <Fact label="Address">{pt.address}</Fact> : null}
                    <Fact label="Last visit">
                      {pt.lastVisit
                        ? `${dayText(pt.lastVisit.day)} · ${doctorLabel(pt.lastVisit.doctor) || "—"}`
                        : "None recorded"}
                    </Fact>
                    <Fact label="Next booked">
                      {pt.nextVisit
                        ? `${dayText(pt.nextVisit.day)}${pt.nextVisit.slot ? ` ${pt.nextVisit.slot}` : ""} · ${doctorLabel(pt.nextVisit.doctor) || "—"}`
                        : "Nothing booked"}
                    </Fact>
                  </dl>
                </Card>

                <Card icon={Hospital} title="Referral">
                  <div className="cfu-what">{data.target}</div>
                  <AvailabilityBadge value={data.availability} />
                  {data.detail ? <p className="cfu-note">“{data.detail}”</p> : null}
                  <dl className="cfu-facts">
                    <Fact label="Referred by">
                      {data.orderedBy || "—"} · {dayText(data.orderedOn)}
                    </Fact>
                    <Fact label="Source">{SOURCE_LABEL[data.source]}</Fact>
                    <Fact label="Calls">
                      {data.attempts
                        ? `${data.attempts} · last ${CALL_LABEL[data.lastCall?.status] || "—"}`
                        : "Not called yet"}
                    </Fact>
                    <Fact label="Status">
                      <StatusCell item={data} />
                    </Fact>
                  </dl>
                </Card>

                {data.desk ? <DeskCard item={data} /> : null}

                {data.otherOpen.length > 0 && (
                  <Card
                    icon={ListChecks}
                    title="Also open for this patient"
                    label="Other open follow-ups"
                  >
                    <ul className="cfu-other">
                      {data.otherOpen.map((o) => (
                        <li key={o.id}>
                          <strong>{o.target}</strong>
                          <StatusBadge status={o.status} />
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}

                <Card icon={CalendarCheck2} title="History">
                  {data.history.length === 0 ? (
                    <p className="dreq__muted">No calls or changes yet.</p>
                  ) : (
                    <ol className="cfu-tl">
                      {data.history.map((h, i) => (
                        <HistoryEntry key={`${h.at}-${i}`} entry={h} />
                      ))}
                    </ol>
                  )}
                </Card>
              </>
            )}
          </div>
        </aside>
      </div>
    </BillDialogLayer>
  );
}
