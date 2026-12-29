import { Check, CircleDashed, CirclePause, Eye, FlaskConical, Timer } from "lucide-react";
import { budgetColour, minutesSince } from "../../../lib/giniflowTime";
import Ico from "../Ico";
import RecentConsultChip from "../RecentConsultChip";
import TokenChip from "../TokenChip";
import LabStepTrack from "../lab/LabStepTrack";
import { ageSex, avatarColour, initials, waitText } from "../lab/labDisplay";
import { CATEGORY, LAB_STAGE, WAIT_WORD, journeySteps } from "./moDisplay";

const REPORT_ICON = { g: Check, a: FlaskConical, n: CircleDashed };

const isPlainClick = (e) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && e.button === 0;

const clock = (iso) =>
  new Date(iso).toLocaleTimeString("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

function WaitChip({ card, now }) {
  const waited =
    minutesSince(card.statusSince, card.pausedAt ? new Date(card.pausedAt) : now) ??
    card.waitMinutes ??
    0;
  const tone = card.pausedAt ? "neutral" : budgetColour(waited, card.waitBudget);
  return (
    <div className="mo-row__wait">
      <span className={`si-tmr si-tmr-${tone}`}>
        <Ico as={card.pausedAt ? CirclePause : Timer} size={12} />
        {card.pausedAt ? "On break" : `${waitText(waited)} ${WAIT_WORD[card.status] || "waiting"}`}
      </span>
      {card.checkedInAt && <span>In since {clock(card.checkedInAt)}</span>}
    </div>
  );
}

export function QueueCard({
  href,
  active,
  disabled,
  title,
  onOpen,
  patient,
  slot,
  meta,
  tags,
  children,
}) {
  const body = (
    <>
      <span
        className="pc-av"
        style={{ background: avatarColour(patient.patientId) }}
        aria-hidden="true"
      >
        {initials(patient.name)}
      </span>
      <div className="pc-body">
        <div className="pc-name">
          <span className="mo-row__name">{patient.name}</span>
          {slot && <span className="mo-row__slot">{slot}</span>}
        </div>
        {meta && <div className="pc-meta">{meta}</div>}
        {tags && <div className="mo-row__tags">{tags}</div>}
        {children}
      </div>
    </>
  );
  if (disabled)
    return (
      <li>
        <button type="button" className="pt-card lab-pt mo-row is-readonly" disabled title={title}>
          {body}
        </button>
      </li>
    );
  return (
    <li>
      <a
        href={href}
        className={`pt-card lab-pt mo-row${active ? " is-active" : ""}`}
        aria-current={active ? "true" : undefined}
        onClick={(e) => {
          if (!onOpen || !isPlainClick(e)) return;
          e.preventDefault();
          onOpen();
        }}
      >
        {body}
      </a>
    </li>
  );
}

export default function MoQueueRow({ card, active, onOpen, readOnly, viewOnly, now }) {
  const category = CATEGORY[card.category];
  const atLab = card.openOrders > 0 && card.resultsStatus !== "ready";
  return (
    <QueueCard
      href={`?visit=${card.visitId}`}
      active={active}
      disabled={readOnly}
      title="Not yours to work up yet"
      onOpen={() => onOpen(card.visitId)}
      patient={card}
      slot={card.slot === "—" ? null : card.slot}
      meta={[ageSex(card), card.fileNo, `Visit ${card.visitNumber}`].filter(Boolean).join(" · ")}
      tags={
        <>
          <TokenChip token={card.token} />
          {category && (
            <span className={`badge ${category.cls}`}>
              <Ico as={category.icon} size={11} /> {category.label}
            </span>
          )}
          <RecentConsultChip recent={card.recentConsult} />
          {viewOnly && (
            <span className="badge b-ink">
              <Ico as={Eye} size={11} /> View only
            </span>
          )}
          {card.otherDoctor && <span className="badge b-ink">{card.otherDoctor}</span>}
        </>
      }
    >
      <WaitChip card={card} now={now} />
      {atLab && (
        <div className="mo-row__lab">
          <Ico as={FlaskConical} size={12} /> {LAB_STAGE[card.labStage] || "at the hospital lab"}
        </div>
      )}
      {card.bios?.length > 0 && (
        <div className="si-bios">
          {card.bios.map((b) => (
            <span key={b.label} className={`sbio sbio-${b.tone}`}>
              {b.label}
            </span>
          ))}
        </div>
      )}
      <LabStepTrack steps={journeySteps(card.status, atLab)} label="Visit progress" bar />
      <div className="mo-row__foot">
        <span className={`si-reports si-reports-${card.reports.tone}`}>
          <Ico as={REPORT_ICON[card.reports.tone] || CircleDashed} size={11} />
          {card.reports.label.replace(/^[✓🧪🔵]\s*/u, "")}
        </span>
        {card.compliancePct != null && <span>{card.compliancePct}% compliance</span>}
      </div>
    </QueueCard>
  );
}
