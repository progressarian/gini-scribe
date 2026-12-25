import { CircleAlert, CirclePause, Timer } from "lucide-react";
import { budgetColour, minutesSince } from "../../../lib/giniflowTime";
import Ico from "../Ico";
import RecentConsultChip from "../RecentConsultChip";
import StabilityChip from "../StabilityChip";
import LabStepTrack from "../lab/LabStepTrack";
import { plainLabel, shortDate, waitText } from "../lab/labDisplay";
import DoctorQueueRow from "./DoctorQueueRow";
import { CATEGORY_BADGE, PRIORITY_CHIP, RESULT_ICONS, trackSteps } from "./doctorDisplay";
import { doctorLabel } from "../../../../shared/labOnly.js";

const stateText = (card, group) => {
  if (group === "withMe") return "In room";
  if (group === "done" || card.visitDay) return card.statusLabel;
  if (card.otherDoctor) return card.otherDoctor;
  return card.results.status === "missing" && !card.testsOptional ? "Blocked" : "Waiting";
};

function VisitTimer({ card, group, now }) {
  if (card.pausedAt) {
    return (
      <span className="si-tmr si-tmr-neutral">
        <Ico as={CirclePause} size={12} /> On break
      </span>
    );
  }
  const waited = minutesSince(card.statusSince, now) ?? card.waitMinutes ?? 0;
  const tone = group === "done" ? "neutral" : budgetColour(waited, card.waitBudget);
  return (
    <span className={`si-tmr si-tmr-${tone}`}>
      <Ico as={Timer} size={12} /> {waitText(waited)}
    </span>
  );
}

export default function DoctorVisitRow({ card, group, now, active, onOpen, showConsultant }) {
  const earlier = !!card.visitDay;
  const chip = PRIORITY_CHIP[card.priority];
  const badge = CATEGORY_BADGE[card.category];
  return (
    <DoctorQueueRow
      href={`/giniflow/station/doctor/${card.visitId}`}
      onOpen={() => onOpen(card, group)}
      patient={card}
      active={active}
      when={earlier ? shortDate(card.visitDay) : card.appointmentTime}
      priorityClass={chip?.cls}
      tags={
        <>
          {chip && (
            <span className={`si-pri ${chip.cls}`}>
              <Ico as={chip.icon} size={11} /> {chip.label}
            </span>
          )}
          {badge && (
            <span className={`badge ${badge.cls}`}>
              <Ico as={badge.icon} size={11} /> {badge.label}
            </span>
          )}
          <StabilityChip stability={card.stability} />
          <RecentConsultChip recent={card.recentConsult} />
        </>
      }
      meta={[
        !earlier && `Visit ${card.visitNumber ?? "—"}`,
        card.sdName && `SD ${card.sdName}`,
        showConsultant && doctorLabel(card.doctorName),
      ]}
      side={
        <>
          {!earlier && <VisitTimer card={card} group={group} now={now} />}
          <span className="doc-row__state">{stateText(card, group)}</span>
        </>
      }
    >
      <LabStepTrack steps={trackSteps(card.journey)} label="Visit progress" />
      <div className="doc-row__facts">
        <span className={`doc-res doc-res--${card.results.status}`}>
          <Ico as={RESULT_ICONS[card.results.status] || CircleAlert} size={12} />
          {plainLabel(card.results.label)}
        </span>
        {card.keyNumbers.map((k) => (
          <span key={k.test}>
            <strong>{k.value}</strong> {k.test}
          </span>
        ))}
      </div>
      {card.priorityReason && (
        <div className="doc-row__reason">
          <Ico as={CircleAlert} size={12} /> {card.priorityReason}
        </div>
      )}
    </DoctorQueueRow>
  );
}
