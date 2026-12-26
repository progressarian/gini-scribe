import {
  ArrowRight,
  CircleCheck,
  CircleHelp,
  ClipboardList,
  Clock,
  FileCheck,
  FileWarning,
  FileX,
  Hand,
  LogIn,
  Pill,
  Salad,
  Signpost,
  SquareArrowOutUpRight,
  TriangleAlert,
  Upload,
  UserCheck,
  UserPlus,
  UserRoundPen,
  UserX,
} from "lucide-react";
import Ico from "../../../components/giniflow/Ico";
import StabilityChip from "../../../components/giniflow/StabilityChip";
import RecentConsultChip from "../../../components/giniflow/RecentConsultChip";
import { RxMoChips } from "./AssignMenu";
import { doctorLabel } from "../../../../shared/labOnly.js";

const REPORT_ICON = { ok: FileCheck, partial: FileWarning, missing: FileX };
const CONFIRMATION_ICON = { confirmed: CircleCheck, pending: Clock, danger: TriangleAlert };

const withoutMark = (text) => String(text || "").replace(/^[^\p{L}\p{N}]+/u, "");

const complianceText = (compliance, isNewPatient) => {
  if (!compliance.known) return isNewPatient ? "New — no history" : "Not reported";
  if (compliance.pct < 60) return "Low — missed doses";
  return compliance.pct <= 80 ? "Partial" : "Good";
};

const BioChip = ({ chip }) => (
  <li className={`tri-bio is-${chip.tone}`} title={`${chip.label} — target ${chip.status}`}>
    <span className="tri-bio__name">{chip.label}</span>
    {chip.previous !== null && chip.previous !== undefined && (
      <>
        <span className="tri-bio__prev">{chip.previous}</span>
        <Ico as={ArrowRight} size={10} />
      </>
    )}
    <strong>{chip.value}</strong>
  </li>
);

const Note = ({ tone, icon, children }) => (
  <p className={`tri-note is-${tone}`}>
    <Ico as={icon} size={13} />
    <span>{children}</span>
  </p>
);

export default function TriageCard({
  card,
  onAssign,
  onUpload,
  onOpen,
  busy,
  rxMos = [],
  onPickRxMo,
}) {
  const { report, compliance, assignment, confirmation } = card;

  return (
    <article className="tri-card" aria-label={card.name}>
      <div className="tri-card__top">
        <div className="tri-card__who">
          <h3 className="tri-card__name">{card.name}</h3>
          <p className="tri-card__id">
            {card.age ?? "—"}
            {(card.sex || "")[0] || ""} · {card.fileNo || "no file no"}
          </p>
        </div>
        <span className="tri-card__slot">{card.slot || "No slot"}</span>
      </div>

      <div className="tri-card__chips">
        {card.arrived ? (
          <span className="tri-pill is-arrived">
            <Ico as={LogIn} size={11} /> Checked in
          </span>
        ) : (
          confirmation && (
            <span
              className={`tri-pill is-${confirmation.tone}`}
              title={`Call status: ${confirmation.statusLabel}`}
            >
              <Ico as={CONFIRMATION_ICON[confirmation.tone] || Clock} size={11} />
              {withoutMark(confirmation.text)}
            </span>
          )
        )}
        <span className="tri-pill">
          {card.isNewPatient ? "New patient · Visit 1" : `Visit ${card.visitNumber}`}
        </span>
        <StabilityChip stability={card.stability} detail />
        <RecentConsultChip recent={card.recentConsult} detail />
        {card.categorySource === "coordinator" && (
          <span
            className="tri-pill"
            title={`Set by ${card.categorySetBy || "a coordinator"} — the auto sweep will not overwrite it`}
          >
            <Ico as={Hand} size={11} /> Set by hand
          </span>
        )}
      </div>

      <div className={`tri-rep is-${report.state}`}>
        <Ico as={REPORT_ICON[report.state] || FileX} size={14} />
        <span className="tri-rep__text">
          {report.text}
          {report.addedLabel && (
            <span className="tri-rep__when">
              {report.addedLabel} · {report.source}
            </span>
          )}
        </span>
        <button
          type="button"
          className="tri-btn tri-btn--sm"
          aria-label={`Upload a report for ${card.name}`}
          onClick={() => onUpload(card)}
        >
          <Ico as={Upload} size={12} /> Upload
        </button>
      </div>

      {card.bios.length > 0 && (
        <ul className="tri-bios">
          {card.bios.map((chip) => (
            <BioChip key={chip.key} chip={chip} />
          ))}
        </ul>
      )}

      <dl className="tri-facts">
        <div>
          <dt>Last visit</dt>
          <dd>{card.lastVisitLabel || "First visit"}</dd>
        </div>
        <div className={`tri-comp is-${compliance.tone}`}>
          <dt>
            <Ico as={Pill} size={12} /> Medicines taken
          </dt>
          <dd>
            {compliance.known && (
              <>
                <span className="tri-comp__bar" aria-hidden="true">
                  <span style={{ width: `${compliance.pct}%` }} />
                </span>
                <strong>{compliance.pct}%</strong>
              </>
            )}
            {complianceText(compliance, card.isNewPatient)}
          </dd>
        </div>
      </dl>

      {card.question && (
        <Note tone="info" icon={CircleHelp}>
          {card.question}
        </Note>
      )}
      {card.symptoms.length > 0 && (
        <Note tone="warn" icon={ClipboardList}>
          Pre-visit: {card.symptoms.join(" · ")}
        </Note>
      )}
      {card.lifestyleFlagged && (
        <Note tone="warn" icon={Salad}>
          Lifestyle concern flagged — see the intake for details
        </Note>
      )}
      {card.routing.map((rule) => (
        <Note key={rule.label} tone="risk" icon={Signpost}>
          <strong>{rule.label}</strong> — {rule.suggest}
        </Note>
      ))}

      {rxMos.length > 0 && onPickRxMo && (
        <div className="tri-rxmo">
          <span className="tri-label">Rx MO</span>
          <RxMoChips
            people={rxMos}
            value={assignment.rxMoId ?? null}
            disabled={busy}
            onPick={(id) => onPickRxMo(card, id)}
          />
        </div>
      )}

      <footer className="tri-card__foot">
        <div className="tri-card__assigned">
          {assignment.assigned ? (
            <span className="tri-assigned">
              <Ico as={UserCheck} size={13} />
              <span>
                {doctorLabel(assignment.doctorName) || assignment.sdName}
                {assignment.doctorName && assignment.sdName ? ` · SD ${assignment.sdName}` : ""}
              </span>
            </span>
          ) : (
            <span className="tri-assigned is-none">
              <Ico as={UserX} size={13} />
              <span>Unassigned</span>
            </span>
          )}
          {assignment.rxMoName && rxMos.length === 0 && (
            <span className="tri-assigned">
              <Ico as={UserRoundPen} size={13} />
              <span>Rx MO {assignment.rxMoName}</span>
            </span>
          )}
        </div>
        <button
          type="button"
          className={`tri-btn${assignment.assigned ? "" : " tri-btn--primary"}`}
          onClick={() => onAssign(card)}
          disabled={busy}
        >
          {!assignment.assigned && <Ico as={UserPlus} size={13} />}
          {assignment.assigned ? "Change" : "Assign"}
        </button>
        {onOpen && (
          <button type="button" className="tri-btn" onClick={() => onOpen(card)}>
            <Ico as={SquareArrowOutUpRight} size={13} /> Open
          </button>
        )}
      </footer>
    </article>
  );
}
