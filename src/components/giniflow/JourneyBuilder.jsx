import { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import Ico from "./Ico";
import Dropdown from "../ui/Dropdown";
import { useFlowStepCatalog, useFlowStaff } from "../../queries/hooks/useFlow";
import { useReceptionTestCatalog } from "../../queries/hooks/useGiniflowReception";
import useAuthStore from "../../stores/authStore";
import { CONDITIONS } from "../../../shared/giniflowConditions.js";
import PaneSection from "./reception/PaneSection";
import "./journeyBuilder.css";
import { doctorLabel } from "../../../shared/labOnly.js";

// The journey reception confirms before an arrival completes: what this patient
// is here for, in the order they will do it.
// docs/gini-flow/29-RECEPTION-JOURNEY-PLAN.md
//
// Presentational — it takes steps and gives steps back. Every option in it comes
// from the catalog, the templates and the staff list, so a step added by an
// admin appears here without a deploy.

// Doctor roles are picked from the doctors list; everyone else from flow_staff.
const DOCTOR_ROLES = ["mo", "sd", "chief", "doctor", "consultant"];

export const minutesOf = (steps) => steps.reduce((sum, s) => sum + (Number(s.minutes) || 0), 0);

function AssignSelect({ step, onChange }) {
  const doctorsList = useAuthStore((s) => s.doctorsList) || [];
  const isDoctor = DOCTOR_ROLES.includes(step.role);
  const isConsultStep = step.chainStatus === "with_doctor";
  const { data: staff = [] } = useFlowStaff(isDoctor ? null : step.role);
  const options = isDoctor
    ? doctorsList
        .filter((d) => !isConsultStep || d.role === "consultant")
        .map((d) => ({ id: d.id, name: doctorLabel(d.short_name || d.name) }))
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
    <div className="jbuild-tests">
      {picked.length > 0 && (
        <ul className="jbuild-tests__list" aria-label="Tests chosen">
          {picked.map((name) => (
            <li className="jbuild-test" key={name}>
              {name} <span className="jbuild-test__price">{rupees(priceOf(name))}</span>
              <button
                type="button"
                className="jbuild-icon jbuild-icon--remove"
                title={`Remove ${name}`}
                aria-label={`Remove ${name}`}
                onClick={() => onChange(picked.filter((n) => n !== name))}
              >
                <Ico as={X} size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Dropdown
        className="jbuild-add"
        ariaLabel="Add a test"
        placeholder={picked.length ? "+ another test" : "+ which tests?"}
        value={null}
        disabled={isLoading}
        options={lab
          .filter((t) => !picked.includes(t.name))
          .map((t) => ({ value: t.name, label: `${t.name} — ${rupees(t.price)}` }))}
        onChange={(name) => onChange([...picked, name])}
      />
      <p className="jbuild-tests__sum">
        {picked.length > 0 ? (
          <>
            {picked.length} test{picked.length === 1 ? "" : "s"} ·{" "}
            <strong>{rupees(total)} to collect</strong>
          </>
        ) : (
          "No tests named — nothing will reach the lab"
        )}
      </p>
    </div>
  );
}

export function VisitTypePicker({
  visitTypes,
  visitTypeId,
  onTypeChange,
  labOnly = false,
  labOnlyMinutes = 0,
  onLabOnly,
  askable = [],
  conditions = {},
  onConditionChange,
}) {
  return (
    <>
      <div className="jbuild-types" role="group" aria-label="Visit type">
        {visitTypes.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`jbuild-type jb-type${!labOnly && t.id === visitTypeId ? " on" : ""}`}
            aria-pressed={!labOnly && t.id === visitTypeId}
            onClick={() => onTypeChange(t.id)}
          >
            {t.label}
            {t.max_time_min > 0 && <span className="jbuild-type__min">{t.max_time_min}m</span>}
          </button>
        ))}
        {(onLabOnly || labOnly) && (
          <button
            type="button"
            className={`jbuild-type jb-type${labOnly ? " on" : ""}`}
            aria-pressed={labOnly}
            onClick={onLabOnly}
          >
            Lab only
            {labOnly && labOnlyMinutes > 0 && (
              <span className="jbuild-type__min">{labOnlyMinutes}m</span>
            )}
          </button>
        )}
      </div>
      {askable.length > 0 && onConditionChange && (
        <div className="jbuild-conds">
          {CONDITIONS.filter((c) => askable.includes(c.key)).map((c) => (
            <label key={c.key} className="jbuild-cond" title={c.hint}>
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
    </>
  );
}

function StepDetail({ step, labOnly, onTests }) {
  if (step.billedIn === "healthray" && !step.machine) {
    return (
      <p className="jbuild-step__note">
        {step.tests?.length
          ? `From the HealthRay bill: ${step.tests.join(", ")} — collect the payment on the Bill tab`
          : "From the HealthRay bill — clears when the bill is paid on the Bill tab"}
      </p>
    );
  }
  if (step.catalogId === "blood_sample") {
    return labOnly && !step.tests?.length ? (
      <p className="jbuild-step__note">
        Tests are taken from the bill and reach the lab once it is paid
      </p>
    ) : (
      <TestPicker picked={step.tests || []} onChange={onTests} />
    );
  }
  if (step.catalogId && step.machine) {
    return <p className="jbuild-step__note">Raises a {step.name} order for the payment desk</p>;
  }
  return null;
}

export function MoveButtons({ name, index, count, disabled = false, onMove }) {
  return (
    <>
      <button
        type="button"
        className="jbuild-icon"
        disabled={disabled || index === 0}
        onClick={() => onMove(-1)}
        title="Move up"
        aria-label={`Move ${name} up`}
      >
        <Ico as={ChevronUp} size={16} />
      </button>
      <button
        type="button"
        className="jbuild-icon"
        disabled={disabled || index === count - 1}
        onClick={() => onMove(1)}
        title="Move down"
        aria-label={`Move ${name} down`}
      >
        <Ico as={ChevronDown} size={16} />
      </button>
    </>
  );
}

const EMPTY_CUSTOM = { name: "", minutes: "" };

export function AddStepRow({ catalog, onAdd, disabled = false }) {
  const [custom, setCustom] = useState(null);

  const addFromCatalog = (catalogId) => {
    const c = catalog.find((x) => x.id === catalogId);
    if (!c) return;
    onAdd({
      catalogId: c.id,
      name: c.name,
      minutes: c.default_duration_min,
      station: c.station,
      role: c.assigned_role,
      chainStatus: c.chain_status,
      machine: !!c.machine,
      source: "added",
    });
  };

  const addCustom = (e) => {
    e.preventDefault();
    if (!custom.name.trim()) return;
    onAdd({
      catalogId: null,
      name: custom.name.trim(),
      minutes: Number(custom.minutes) || 0,
      station: null,
      role: null,
      chainStatus: null,
      source: "custom",
    });
    setCustom(null);
  };

  if (custom) {
    return (
      <form className="jbuild-foot" onSubmit={addCustom}>
        <input
          autoFocus
          className="jbuild-in"
          aria-label="Custom step name"
          placeholder="What is this step?"
          value={custom.name}
          onChange={(e) => setCustom({ ...custom, name: e.target.value })}
        />
        <input
          className="jbuild-in jbuild-in--min"
          type="number"
          min="0"
          aria-label="Custom step minutes"
          placeholder="Min"
          value={custom.minutes}
          onChange={(e) => setCustom({ ...custom, minutes: e.target.value })}
        />
        <button
          className="st-btn st-btn-grn"
          type="submit"
          disabled={disabled || !custom.name.trim()}
        >
          Add step
        </button>
        <button className="st-btn st-btn-g" type="button" onClick={() => setCustom(null)}>
          Cancel
        </button>
      </form>
    );
  }
  return (
    <div className="jbuild-foot">
      <Dropdown
        className="jbuild-add"
        ariaLabel="Add a step"
        placeholder="+ Add step"
        value={null}
        disabled={disabled || !catalog.length}
        options={catalog.map((c) => ({
          value: c.id,
          label: `${c.name} (${c.default_duration_min}m)`,
        }))}
        onChange={addFromCatalog}
      />
      <button
        type="button"
        className="st-btn st-btn-g"
        disabled={disabled}
        onClick={() => setCustom(EMPTY_CUSTOM)}
      >
        <Ico as={Plus} size={14} /> Custom step
      </button>
    </div>
  );
}

export default function JourneyBuilder({ steps, onChange, labOnly = false }) {
  // /flow/step-catalog already withholds the lab's background stages — they
  // belong to a test, not to a patient's journey, and the older module has the
  // scar to prove it. Nothing to filter here.
  const { data: catalog = [] } = useFlowStepCatalog();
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

  return (
    <PaneSection
      title="Journey"
      meta={
        steps.length > 0
          ? `${steps.length} step${steps.length === 1 ? "" : "s"} · about ${minutesOf(steps)} min`
          : null
      }
      flush
    >
      {steps.length === 0 ? (
        <p className="jbuild-empty">
          <strong>No steps yet</strong>
          This visit type has no default journey. Add the stops this patient needs.
        </p>
      ) : (
        <ol className="jbuild-steps">
          {steps.map((step, i) => (
            <li className="jbuild-step jb-step" key={`${step.catalogId || "custom"}-${i}`}>
              <div className="jbuild-step__row">
                <span className="jbuild-step__no" aria-hidden="true">
                  {i + 1}
                </span>
                <span className="jbuild-step__name">{step.name}</span>
                <label className="jbuild-min">
                  <input
                    className="jbuild-in"
                    type="number"
                    min="0"
                    aria-label={`Minutes for ${step.name}`}
                    value={step.minutes}
                    onChange={(e) => replace(i, { minutes: e.target.value })}
                  />
                  min
                </label>
                <AssignSelect step={step} onChange={(patch) => replace(i, patch)} />
                <span className="jbuild-step__acts">
                  <MoveButtons
                    name={step.name}
                    index={i}
                    count={steps.length}
                    onMove={(by) => move(i, by)}
                  />
                  <button
                    type="button"
                    className="jbuild-icon jbuild-icon--remove"
                    title="Remove step"
                    aria-label={`Remove ${step.name}`}
                    onClick={() => onChange(steps.filter((_, idx) => idx !== i))}
                  >
                    <Ico as={X} size={16} />
                  </button>
                </span>
              </div>
              <StepDetail
                step={step}
                labOnly={labOnly}
                onTests={(tests) => replace(i, { tests })}
              />
            </li>
          ))}
        </ol>
      )}

      <AddStepRow catalog={catalog} onAdd={(step) => onChange([...steps, step])} />
    </PaneSection>
  );
}
