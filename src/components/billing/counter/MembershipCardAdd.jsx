import { useEffect, useId, useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import { useAddMembershipCard, useDepositPatientSearch } from "../../../queries/hooks/useBilling";
import { useMembershipPlans } from "../../../queries/hooks/useBillingMaster";
import { errorOf } from "../format";
import { fmtDate } from "../../../utils/helpers";
import { CountField, todayText } from "./MembershipCardEdit";

const KINDS = [
  { used: "consult_used", count: "consult_count", title: "Consultations", noun: "consultations" },
  {
    used: "dietitian_used",
    count: "dietitian_count",
    title: "Dietitian visits",
    noun: "dietitian visits",
  },
];

const emptyForm = () => ({
  plan_id: "",
  started_on: todayText(),
  consult_used: "0",
  dietitian_used: "0",
  reason: "",
});

const countOf = (text) => (/^\d+$/.test(text) ? Number(text) : null);

const idLine = (patient) =>
  [patient?.file_no, patient?.health_id, patient?.phone].filter(Boolean).join(" · ");

function problemsOf(form, plan) {
  const problems = {};
  if (form.started_on && form.started_on > todayText())
    problems.started_on = "Member since can't be in the future.";
  for (const kind of KINDS) {
    const used = countOf(form[kind.used]);
    if (used === null) problems[kind.used] = `Enter how many ${kind.noun} were already used.`;
    else if (plan && used > plan[kind.count])
      problems[kind.used] = `Can't be more than the plan's ${plan[kind.count]}.`;
  }
  return problems;
}

function blockedReasonOf({ patient, plan, problems, reason }) {
  if (!patient) return "Choose the patient the card is for.";
  if (!plan) return "Choose a membership plan.";
  const message = Object.values(problems)[0];
  if (message) return message;
  if (!reason.trim()) return "Enter a reason for adding the card.";
  return null;
}

function PatientPicker({ id, onPick }) {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const { data: found, isFetching, isError } = useDepositPatientSearch(debounced);
  const rows = found ?? [];

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  return (
    <div className="bc-member__wide">
      <label className="bc-field" htmlFor={`${id}-patient`}>
        <span className="bc-field__lbl">
          Patient <span aria-hidden="true">*</span>
        </span>
        <input
          id={`${id}-patient`}
          className="bc-field__in"
          type="search"
          autoComplete="off"
          value={search}
          placeholder="Search by patient name, file no. or phone"
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      {debounced.length >= 2 && (
        <ul className="bc-deposit__people" aria-label="Matching patients" aria-live="polite">
          {isFetching && !rows.length ? <li className="bc-hint">Searching…</li> : null}
          {isError ? <li className="bc-err">Patients could not be searched. Try again.</li> : null}
          {!isFetching && !isError && !rows.length ? (
            <li className="bc-hint">No patient matches “{debounced}”.</li>
          ) : null}
          {rows.map((row) => (
            <li key={row.id}>
              <button type="button" className="bc-deposit__person" onClick={() => onPick(row)}>
                <strong>{row.name}</strong>
                <span className="bc-hint">
                  {idLine(row) || "—"}
                  {row.age ? ` · ${row.age}${row.sex ? `/${String(row.sex).charAt(0)}` : ""}` : ""}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function MembershipCardAdd({ onDone, onCancel }) {
  const id = useId();
  const plans = useMembershipPlans();
  const add = useAddMembershipCard();
  const [patient, setPatient] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState(null);

  const planList = plans.data ?? [];
  const plan = planList.find((item) => String(item.id) === form.plan_id) ?? null;
  const problems = problemsOf(form, plan);
  const blockedReason = blockedReasonOf({ patient, plan, problems, reason: form.reason });

  const set = (key) => (value) => setForm((prev) => ({ ...prev, [key]: value }));

  const review = (e) => {
    e.preventDefault();
    setError(null);
    if (blockedReason) return;
    setConfirming(true);
  };

  const save = async () => {
    setError(null);
    try {
      const card = await add.mutateAsync({
        patient_id: patient.id,
        plan_id: plan.id,
        started_on: form.started_on || null,
        consult_used: countOf(form.consult_used),
        dietitian_used: countOf(form.dietitian_used),
        reason: form.reason.trim(),
      });
      setConfirming(false);
      onDone(card);
    } catch (err) {
      setError(errorOf(err, "The membership card could not be added"));
    }
  };

  const leftOf = (kind) => (plan ? plan[kind.count] - (countOf(form[kind.used]) ?? 0) : null);

  return (
    <form
      className="bc-card bc-member bc-member__sell bc-member__form"
      onSubmit={review}
      aria-label="Add membership card"
    >
      <div className="bc-member__top">
        <button type="button" className="st-btn st-btn-g" onClick={onCancel}>
          ← All cards
        </button>
      </div>
      <h3 className="bc-card__heading bc-member__wide">Add membership</h3>
      <p className="bc-hint bc-member__wide">
        For a membership bought outside a Scribe bill. To sell a new membership, add the plan to the
        patient's bill at the counter instead.
      </p>
      {patient ? (
        <div className="bc-field bc-member__wide">
          <span className="bc-field__lbl">Patient</span>
          <div className="bc-member__top">
            <span>
              <strong>{patient.name}</strong>
              {idLine(patient) ? <span className="bc-hint"> · {idLine(patient)}</span> : null}
            </span>
            <button type="button" className="st-btn st-btn-g" onClick={() => setPatient(null)}>
              Change patient
            </button>
          </div>
        </div>
      ) : (
        <PatientPicker id={id} onPick={setPatient} />
      )}
      <label className="bc-field" htmlFor={`${id}-plan`}>
        <span className="bc-field__lbl">
          Plan <span aria-hidden="true">*</span>
        </span>
        <select
          id={`${id}-plan`}
          className="bc-field__in"
          required
          value={form.plan_id}
          disabled={plans.isLoading}
          onChange={(e) => set("plan_id")(e.target.value)}
        >
          <option value="">{plans.isLoading ? "Loading plans…" : "Choose a plan"}</option>
          {planList.map((item) => (
            <option key={item.id} value={String(item.id)}>
              {item.name}
              {item.is_active ? "" : " (not on sale)"}
            </option>
          ))}
        </select>
        {plans.isError ? (
          <span className="bc-err">Plans could not be loaded. Reload the page to try again.</span>
        ) : plan ? (
          <span className="bc-head__meta">
            {plan.consult_count} consultations · {plan.dietitian_count} dietitian visits
          </span>
        ) : null}
      </label>
      <label className="bc-field" htmlFor={`${id}-since`}>
        <span className="bc-field__lbl">Member since</span>
        <input
          id={`${id}-since`}
          type="date"
          className="bc-field__in"
          max={todayText()}
          value={form.started_on}
          aria-invalid={Boolean(problems.started_on)}
          onChange={(e) => set("started_on")(e.target.value)}
        />
        {problems.started_on && <span className="bc-err">{problems.started_on}</span>}
      </label>
      <div className="bc-member__wide bc-member__countrow">
        {KINDS.map((kind) => {
          const left = leftOf(kind);
          return (
            <CountField
              key={kind.used}
              id={`${id}-${kind.used}`}
              label={`${kind.title} already used`}
              value={form[kind.used]}
              min={0}
              hint={left === null ? "Choose a plan first" : `${left} left after adding`}
              error={problems[kind.used]}
              onChange={set(kind.used)}
            />
          );
        })}
      </div>
      <label className="bc-field bc-member__wide" htmlFor={`${id}-reason`}>
        <span className="bc-field__lbl">
          Reason <span aria-hidden="true">*</span>
        </span>
        <textarea
          id={`${id}-reason`}
          className="bc-field__in"
          rows={2}
          required
          maxLength={500}
          placeholder="e.g. Bought on paper receipt R-1042 before Scribe billing"
          value={form.reason}
          onChange={(e) => set("reason")(e.target.value)}
        />
      </label>
      <div className="bc-member__actions">
        <button type="button" className="st-btn st-btn-g" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="submit"
          className="st-btn"
          disabled={Boolean(blockedReason) || add.isPending}
          aria-describedby={blockedReason ? `${id}-blocked` : undefined}
        >
          Review card
        </button>
      </div>
      {blockedReason && (
        <div id={`${id}-blocked`} className="bc-hint bc-member__wide">
          {blockedReason}
        </div>
      )}
      <ConfirmModal
        open={confirming}
        variant="primary"
        title={patient && plan ? `Add a ${plan.name} card for ${patient.name}?` : "Add card?"}
        confirmLabel={add.isPending ? "Adding…" : "Add card"}
        cancelLabel="Go back"
        busy={add.isPending}
        error={error}
        message={
          patient && plan ? (
            <div className="bc-edit-summary">
              <div>
                {patient.name}
                {idLine(patient) ? ` (${idLine(patient)})` : ""}
              </div>
              <ul>
                <li>Plan: {plan.name}</li>
                <li>
                  Member since:{" "}
                  {form.started_on ? fmtDate(form.started_on) : `${fmtDate(todayText())} (today)`}
                </li>
                {KINDS.map((kind) => (
                  <li key={kind.used}>
                    {kind.title}: {countOf(form[kind.used]) ?? 0} used of {plan[kind.count]} ·{" "}
                    <strong>{leftOf(kind)} left</strong>
                  </li>
                ))}
              </ul>
              <div>No bill is created and no payment is recorded.</div>
              <div>Reason: {form.reason.trim()}</div>
            </div>
          ) : null
        }
        onConfirm={save}
        onCancel={() => setConfirming(false)}
      />
    </form>
  );
}
