import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import Ico from "./Ico";
import { useFlowStepCatalog, useFlowStaff } from "../../queries/hooks/useFlow";
import { useReceptionTestCatalog } from "../../queries/hooks/useGiniflowReception";
import useAuthStore from "../../stores/authStore";
import { CONDITIONS } from "../../../shared/giniflowConditions.js";

// The journey reception confirms before an arrival completes: what this patient
// is here for, in the order they will do it.
// docs/gini-flow/29-RECEPTION-JOURNEY-PLAN.md
//
// Presentational — it takes steps and gives steps back. Every option in it comes
// from the catalog, the templates and the staff list, so a step added by an
// admin appears here without a deploy.

// Doctor roles are picked from the doctors list; everyone else from flow_staff.
const DOCTOR_ROLES = ["mo", "sd", "chief", "doctor", "consultant"];

const minutesOf = (steps) => steps.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

function AssignSelect({ step, onChange }) {
  const doctorsList = useAuthStore((s) => s.doctorsList) || [];
  const isDoctor = DOCTOR_ROLES.includes(step.role);
  const isConsultStep = step.chainStatus === "with_doctor";
  const { data: staff = [] } = useFlowStaff(isDoctor ? null : step.role);
  const options = isDoctor
    ? doctorsList
        .filter((d) => !isConsultStep || d.role === "consultant")
        .map((d) => ({ id: d.id, name: d.short_name || d.name }))
    : staff.map((s) => ({ id: s.id, name: s.name }));
  const missing = isConsultStep && !step.staffId;

  return (
    <select
      className="jb-assign"
      aria-label={isConsultStep ? "Consultant" : `Assign ${step.name}`}
      aria-invalid={missing || undefined}
      required={isConsultStep}
      value={step.staffId || ""}
      onChange={(e) => {
        const picked = options.find((o) => String(o.id) === e.target.value);
        onChange({ staffId: picked ? String(picked.id) : null, staffName: picked?.name || null });
      }}
    >
      <option value="">{isConsultStep ? "Choose consultant" : step.role || "anyone"}</option>
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
}

const rupees = (n) => `₹${Number(n || 0).toLocaleString("en-IN")}`;

// Which tests to draw. "Blood Sample" is a stop, not a test — so the desk names
// the tests here and the check-in raises one lab order for them, priced from the
// catalogue and left for the payment desk to clear.
export function TestPicker({ picked, onChange, withMachines = false }) {
  const { data: catalog = [], isLoading } = useReceptionTestCatalog();
  const lab = withMachines ? catalog : catalog.filter((t) => t.category !== "machine");
  const priceOf = (name) => lab.find((t) => t.name === name)?.price ?? 0;
  const total = picked.reduce((sum, n) => sum + priceOf(n), 0);

  return (
    <div className="jb-tests">
      {picked.map((name) => (
        <span className="jb-test" key={name}>
          {name} <span className="jb-test-p">{rupees(priceOf(name))}</span>
          <button
            type="button"
            title={`Remove ${name}`}
            aria-label={`Remove ${name}`}
            onClick={() => onChange(picked.filter((n) => n !== name))}
          >
            <Ico as={X} size={11} />
          </button>
        </span>
      ))}
      <select
        className="jb-test-add"
        value=""
        disabled={isLoading}
        onChange={(e) => e.target.value && onChange([...picked, e.target.value])}
      >
        <option value="">{picked.length ? "+ another test" : "+ which tests?"}</option>
        {lab
          .filter((t) => !picked.includes(t.name))
          .map((t) => (
            <option key={t.name} value={t.name}>
              {t.name} — {rupees(t.price)}
            </option>
          ))}
      </select>
      {picked.length > 0 && (
        <span className="jb-test-total">
          {picked.length} test{picked.length === 1 ? "" : "s"} · {rupees(total)} to collect
        </span>
      )}
      {picked.length === 0 && (
        <span className="jb-test-none">No tests named — nothing will reach the lab</span>
      )}
    </div>
  );
}

export default function JourneyBuilder({
  steps,
  onChange,
  visitTypes,
  visitTypeId,
  onTypeChange,
  labOnly = false,
  onLabOnly,
  // Only the conditions this type's template actually uses are asked about, so
  // a journey with no conditional steps shows no questions at all.
  askable = [],
  conditions = {},
  onConditionChange,
}) {
  // /flow/step-catalog already withholds the lab's background stages — they
  // belong to a test, not to a patient's journey, and the older module has the
  // scar to prove it. Nothing to filter here.
  const { data: catalog = [] } = useFlowStepCatalog();
  const [custom, setCustom] = useState(null);
  const doctorsLoaded = useAuthStore((s) => s.doctorsList?.length > 0);
  const fetchDoctorsList = useAuthStore((s) => s.fetchDoctorsList);

  useEffect(() => {
    if (!doctorsLoaded) fetchDoctorsList();
  }, [doctorsLoaded, fetchDoctorsList]);

  const replace = (i, patch) =>
    onChange(steps.map((s, idx) => (idx === i ? { ...s, ...patch } : s)));

  const move = (i, by) => {
    const to = i + by;
    if (to < 0 || to >= steps.length) return;
    const next = [...steps];
    [next[i], next[to]] = [next[to], next[i]];
    onChange(next);
  };

  const addFromCatalog = (catalogId) => {
    const c = catalog.find((x) => x.id === catalogId);
    if (!c) return;
    onChange([
      ...steps,
      {
        catalogId: c.id,
        name: c.name,
        minutes: c.default_duration_min,
        station: c.station,
        role: c.assigned_role,
        chainStatus: c.chain_status,
        machine: !!c.machine,
        source: "added",
      },
    ]);
  };

  const addCustom = (e) => {
    e.preventDefault();
    if (!custom.name.trim()) return;
    onChange([
      ...steps,
      {
        catalogId: null,
        name: custom.name.trim(),
        minutes: Number(custom.minutes) || 0,
        station: custom.station.trim() || null,
        role: null,
        chainStatus: null,
        source: "custom",
      },
    ]);
    setCustom(null);
  };

  return (
    <div className="jb">
      <div className="jb-types">
        {visitTypes.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`jb-type${!labOnly && t.id === visitTypeId ? " on" : ""}`}
            onClick={() => onTypeChange(t.id)}
          >
            {t.label}
            <span className="jb-type-min">{t.max_time_min}m</span>
          </button>
        ))}
        {(onLabOnly || labOnly) && (
          <button
            type="button"
            className={`jb-type${labOnly ? " on" : ""}`}
            aria-pressed={labOnly}
            onClick={onLabOnly}
          >
            Lab only
            <span className="jb-type-min">{minutesOf(steps)}m</span>
          </button>
        )}
      </div>

      {askable.length > 0 && onConditionChange && (
        <div className="jb-conds">
          {CONDITIONS.filter((c) => askable.includes(c.key)).map((c) => (
            <label key={c.key} className="jb-cond" title={c.hint}>
              <input
                type="checkbox"
                checked={conditions[c.key] !== false}
                onChange={(e) => onConditionChange(c.key, e.target.checked)}
              />
              {c.question}
            </label>
          ))}
        </div>
      )}

      <div className="jb-head">
        <span>Step</span>
        <span className="jb-h-min">Min</span>
        <span className="jb-h-assign">Assigned</span>
        <span />
      </div>

      {steps.length === 0 && (
        <div className="empty-note">
          No steps yet — this visit type has no default journey. Add the stops this patient needs.
        </div>
      )}

      {steps.map((step, i) => (
        <div className="jb-step-wrap" key={`${step.catalogId || "custom"}-${i}`}>
          <div className="jb-step">
            <span className="jb-move">
              <button
                type="button"
                disabled={i === 0}
                onClick={() => move(i, -1)}
                title="Move up"
                aria-label={`Move ${step.name} up`}
              >
                <Ico as={ChevronUp} size={12} />
              </button>
              <button
                type="button"
                disabled={i === steps.length - 1}
                onClick={() => move(i, 1)}
                title="Move down"
                aria-label={`Move ${step.name} down`}
              >
                <Ico as={ChevronDown} size={12} />
              </button>
            </span>
            <span className="jb-name">
              {i + 1}. {step.name}
            </span>
            <input
              className="jb-dur"
              type="number"
              min="0"
              value={step.minutes}
              onChange={(e) => replace(i, { minutes: e.target.value })}
            />
            <AssignSelect step={step} onChange={(patch) => replace(i, patch)} />
            <button
              type="button"
              className="jb-remove"
              title="Remove step"
              aria-label={`Remove ${step.name}`}
              onClick={() => onChange(steps.filter((_, idx) => idx !== i))}
            >
              <Ico as={X} size={13} />
            </button>
          </div>
          {step.billedIn === "healthray" && !step.machine ? (
            <div className="jb-tests">
              <span className="jb-test-total">
                {step.tests?.length
                  ? `From the HealthRay bill: ${step.tests.join(", ")} — collect the payment on the Bill tab`
                  : "From the HealthRay bill — clears when the bill is paid on the Bill tab"}
              </span>
            </div>
          ) : step.catalogId === "blood_sample" ? (
            <TestPicker picked={step.tests || []} onChange={(tests) => replace(i, { tests })} />
          ) : null}
          {step.catalogId && step.machine && (
            <div className="jb-tests">
              <span className="jb-test-total">Raises a {step.name} order for the payment desk</span>
            </div>
          )}
        </div>
      ))}

      <select className="jb-add" value="" onChange={(e) => addFromCatalog(e.target.value)}>
        <option value="">+ Add step</option>
        {catalog.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} ({c.default_duration_min}m)
          </option>
        ))}
      </select>

      {custom ? (
        <form className="jb-custom" onSubmit={addCustom}>
          <input
            autoFocus
            className="ar-reason-input"
            placeholder="What is this step?"
            value={custom.name}
            onChange={(e) => setCustom({ ...custom, name: e.target.value })}
          />
          <input
            className="ar-reason-input jb-dur"
            type="number"
            min="0"
            placeholder="Min"
            value={custom.minutes}
            onChange={(e) => setCustom({ ...custom, minutes: e.target.value })}
          />
          <button className="st-btn st-btn-blu" type="submit">
            Add
          </button>
          <button className="st-btn st-btn-ghost" type="button" onClick={() => setCustom(null)}>
            Cancel
          </button>
        </form>
      ) : (
        <button
          type="button"
          className="jb-add-custom"
          onClick={() => setCustom({ name: "", minutes: "", station: "" })}
        >
          + Custom step (type your own)
        </button>
      )}

      <div className="jb-total">
        <strong>
          {steps.length} step{steps.length === 1 ? "" : "s"} · Est. {minutesOf(steps)} min
        </strong>
      </div>
    </div>
  );
}
