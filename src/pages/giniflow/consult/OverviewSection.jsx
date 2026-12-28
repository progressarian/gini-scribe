import {
  CalendarClock,
  Circle,
  CircleCheck,
  FlaskConical,
  LayoutList,
  MessageSquareText,
  Stethoscope,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";
import Ico from "../../../components/giniflow/Ico";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import { dayText } from "../../../components/giniflow/lab/labDisplay";
import DiagnosisTextBox from "../../../components/diagnosis/DiagnosisTextBox";

// Overview — gini-doctor-final.html `s-overview`.
//
// Three sources of concern, never merged (plan §6.1): a number from a machine, a
// sentence from the patient, and a change over time are different kinds of
// evidence, and a consultant weighs them differently.

const TONE_ICON = { red: TrendingUp, amber: TriangleAlert, green: CircleCheck };

const MOVEMENT_ICON = { worse: TrendingUp, better: TrendingDown };

function ConcernBlock({ icon, title, rows, empty }) {
  return (
    <div className="cn-block">
      <div className="cn-head">
        <Ico as={icon} size={13} /> {title}
      </div>
      {rows.length === 0 && <div className="cn-empty">{empty}</div>}
      {rows.map((r, i) => (
        <div className="cn-row" key={`${r.key || r.title}-${i}`}>
          <span className={`cn-ico cn-ico--${r.tone || "none"}`}>
            <Ico as={TONE_ICON[r.tone] || Circle} size={13} />
          </span>
          <span>
            <strong>{r.title}</strong>
            {r.detail ? ` — ${r.detail}` : ""}
          </span>
        </div>
      ))}
    </div>
  );
}

export default function OverviewSection({
  consult,
  onTile,
  diagnosisEditor,
  readOnly = false,
  onToast,
}) {
  const { concerns, tiles, diagnoses, moPlan } = consult;

  return (
    <section className="csec" id="s-overview">
      <div className="cs-head">
        <SectionTitle icon={LayoutList}>Overview — visit {consult.visitNumber ?? "—"}</SectionTitle>
        <span className="cs-sub">today's concerns · key numbers · diagnoses</span>
      </div>

      {/* The MO's workup, read first and never edited here — the consultant is
          reading what another clinician concluded, not rewriting it. */}
      {moPlan?.plan && (
        <div className="mo-plan">
          <div className="cn-head">
            <Ico as={Stethoscope} size={13} /> Chief Endocrinologist plan
            {moPlan.author ? ` — ${moPlan.author}` : ""}
          </div>
          <p>{moPlan.plan}</p>
        </div>
      )}

      <div className="cn-grid">
        <ConcernBlock
          icon={FlaskConical}
          title="From reports"
          rows={concerns.reports}
          empty="No results to read yet."
        />
        <ConcernBlock
          icon={MessageSquareText}
          title="Patient reported"
          rows={concerns.patient}
          empty="Nothing recorded before this visit."
        />
        <ConcernBlock
          icon={CalendarClock}
          title="Since last visit"
          rows={concerns.sinceLast}
          empty="No change recorded since the last visit."
        />
      </div>

      <div className="cs-head">
        <h3>Key numbers</h3>
        <span className="cs-sub">tap any for the trend</span>
      </div>
      <div className="ktiles">
        {tiles.map((t) => (
          <button
            type="button"
            key={t.key}
            className={`ktile kt-${t.status}`}
            onClick={() => onTile(t)}
          >
            <div className="kt-val">
              {t.value ?? "—"}
              <span className="kt-unit">{t.unit}</span>
            </div>
            <div className="kt-lab">
              {t.label}
              {t.readOn && <span className="kt-day"> · {dayText(t.readOn)}</span>}
            </div>
            <div className={`kt-delta kt-delta--${t.movement || "none"}`}>
              {MOVEMENT_ICON[t.movement] && t.previous != null && (
                <Ico as={MOVEMENT_ICON[t.movement]} size={12} />
              )}{" "}
              {t.previous == null
                ? t.value == null
                  ? "No reading yet"
                  : "No previous reading"
                : t.movement === "worse"
                  ? `Worse — from ${t.previous}`
                  : t.movement === "better"
                    ? `Better — from ${t.previous}`
                    : `Stable — was ${t.previous}`}
            </div>
          </button>
        ))}
      </div>

      <div className="cs-head">
        <h3>Diagnoses</h3>
        <span className="cs-sub">{diagnoses.length} active</span>
      </div>
      <DiagnosisTextBox editor={diagnosisEditor} editable={!readOnly} onToast={onToast} />
    </section>
  );
}
