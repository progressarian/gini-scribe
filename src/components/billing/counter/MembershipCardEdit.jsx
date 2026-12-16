import { useEffect, useId, useRef, useState } from "react";
import ConfirmModal from "../../ui/ConfirmModal";
import { useEditMembershipCard } from "../../../queries/hooks/useBilling";
import { useMembershipPlans } from "../../../queries/hooks/useBillingMaster";
import { errorOf } from "../format";
import { fmtDate } from "../../../utils/helpers";

const STATUS_TEXT = { active: "Active", exhausted: "Used up", cancelled: "Cancelled" };

export const todayText = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const KINDS = [
  {
    key: "consult",
    kind: "consultation",
    total: "consult_total",
    used: "consult_used",
    left: "consult_left",
    title: "Consultations",
    noun: "consultations",
  },
  {
    key: "dietitian",
    kind: "dietitian",
    total: "dietitian_total",
    used: "dietitian_used",
    left: "dietitian_left",
    title: "Dietitian visits",
    noun: "dietitian visits",
  },
];

const usedOf = (card, kind) => card[kind.total] - card[kind.left];

const billUsedOf = (card, kind) =>
  (card.uses ?? []).filter(
    (use) => use.kind === kind.kind && use.source === "bill" && !use.reversed_at,
  ).length;

const initialForm = (card) => ({
  plan_id: String(card.plan.id),
  consult_total: String(card.consult_total),
  consult_used: String(usedOf(card, KINDS[0])),
  dietitian_total: String(card.dietitian_total),
  dietitian_used: String(usedOf(card, KINDS[1])),
  started_on: card.started_on ?? "",
  status: card.status === "cancelled" ? "cancelled" : "active",
  reason: "",
});

const countOf = (text) => (/^\d+$/.test(text) ? Number(text) : null);

function changesOf(card, form, planName) {
  const body = {};
  const rows = [];
  const left = {};
  if (form.plan_id !== String(card.plan.id)) {
    body.plan_id = Number(form.plan_id);
    rows.push(["Plan", card.plan.name, planName(form.plan_id)]);
  }
  for (const kind of KINDS) {
    const usedBefore = usedOf(card, kind);
    const total = countOf(form[kind.total]) ?? card[kind.total];
    const used = countOf(form[kind.used]) ?? usedBefore;
    if (total !== card[kind.total]) {
      body[kind.total] = total;
      rows.push([`Total ${kind.noun}`, card[kind.total], total]);
    }
    if (used !== usedBefore) {
      body[kind.used] = used;
      rows.push([`${kind.title} used`, usedBefore, used]);
    }
    left[kind.key] = total - used;
  }
  if ((form.started_on || null) !== (card.started_on ?? null)) {
    body.started_on = form.started_on || null;
    rows.push([
      "Member since",
      card.started_on ? fmtDate(card.started_on) : "Not recorded",
      form.started_on ? fmtDate(form.started_on) : "Not recorded",
    ]);
  }
  const wasCancelled = card.status === "cancelled";
  if ((form.status === "cancelled") !== wasCancelled) body.status = form.status;
  const status =
    form.status === "cancelled"
      ? "cancelled"
      : left.consult === 0 && left.dietitian === 0
        ? "exhausted"
        : "active";
  if (status !== card.status) {
    rows.push(["Status", STATUS_TEXT[card.status], STATUS_TEXT[status]]);
  }
  return {
    body,
    rows,
    consultLeft: left.consult,
    dietitianLeft: left.dietitian,
    status,
  };
}

function problemsOf(card, form) {
  const problems = {};
  for (const kind of KINDS) {
    const total = countOf(form[kind.total]);
    const used = countOf(form[kind.used]);
    const onBills = billUsedOf(card, kind);
    if (total === null) problems[kind.total] = `Enter a whole number of ${kind.noun}.`;
    if (used === null) problems[kind.used] = `Enter how many ${kind.noun} were used.`;
    else if (total !== null && used > total)
      problems[kind.used] = `Can't be more than the total (${total}).`;
    else if (used < onBills)
      problems[kind.used] = `${onBills} used on bills — take them off the bill to give them back.`;
  }
  if (countOf(form.consult_total) === 0 && countOf(form.dietitian_total) === 0)
    problems.consult_total = "A card needs at least one consultation or dietitian visit.";
  if (form.started_on && form.started_on > todayText())
    problems.started_on = "Member since can't be in the future.";
  return problems;
}

const PROBLEM_FIELDS = {
  consult_total: "Total consultations",
  consult_used: "Consultations used",
  dietitian_total: "Total dietitian visits",
  dietitian_used: "Dietitian visits used",
  started_on: "Member since",
};

function blockedReasonOf({ problems, nothingChanged, reason }) {
  const [field, message] = Object.entries(problems)[0] ?? [];
  if (field) return `${PROBLEM_FIELDS[field]}: ${message}`;
  if (nothingChanged) return "Change a field to save the card.";
  if (!reason.trim()) return "Enter a reason for the change.";
  return null;
}

export function CountField({ id, label, value, min, hint, error, onChange }) {
  return (
    <label className="bc-field" htmlFor={id}>
      <span className="bc-field__lbl">
        {label} <span aria-hidden="true">*</span>
      </span>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={1000}
        step={1}
        required
        className="bc-field__in"
        value={value}
        aria-invalid={Boolean(error)}
        aria-describedby={`${id}-hint`}
        onChange={(e) => onChange(e.target.value)}
      />
      <span id={`${id}-hint`} className={error ? "bc-err" : "bc-head__meta"}>
        {error || hint}
      </span>
    </label>
  );
}

function CountGroup({ id, card, kind, form, problems, set }) {
  const total = countOf(form[kind.total]);
  const used = countOf(form[kind.used]);
  const left = total !== null && used !== null ? total - used : null;
  const onBills = billUsedOf(card, kind);
  return (
    <fieldset className="bc-member__counts">
      <legend className="bc-field__lbl">{kind.title}</legend>
      <CountField
        id={`${id}-${kind.key}-total`}
        label={`Total ${kind.noun}`}
        value={form[kind.total]}
        min={0}
        hint="Everything the card includes"
        error={problems[kind.total]}
        onChange={set(kind.total)}
      />
      <CountField
        id={`${id}-${kind.key}-used`}
        label={`${kind.title} used`}
        value={form[kind.used]}
        min={onBills}
        hint={
          left === null
            ? ""
            : `${left} left after saving${onBills ? ` · ${onBills} used on bills` : ""}`
        }
        error={problems[kind.used]}
        onChange={set(kind.used)}
      />
    </fieldset>
  );
}

export default function MembershipCardEdit({ card, onDone, onCancel }) {
  const id = useId();
  const plans = useMembershipPlans();
  const edit = useEditMembershipCard();
  const [form, setForm] = useState(() => initialForm(card));
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState(null);
  const formRef = useRef(null);

  useEffect(() => {
    formRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  const planList = plans.data ?? [];
  const planName = (planId) =>
    planList.find((plan) => String(plan.id) === planId)?.name ?? card.plan.name;
  const summary = changesOf(card, form, planName);
  const problems = problemsOf(card, form);
  const nothingChanged = !Object.keys(summary.body).length;
  const cancelling = summary.body.status === "cancelled";
  const reactivating = summary.body.status === "active";
  const blockedReason = blockedReasonOf({ problems, nothingChanged, reason: form.reason });

  const set = (key) => (value) => setForm((prev) => ({ ...prev, [key]: value }));

  const choosePlan = (planId) => {
    const plan = planList.find((item) => String(item.id) === planId);
    setForm((prev) => ({
      ...prev,
      plan_id: planId,
      ...(plan && planId !== String(card.plan.id)
        ? {
            consult_total: String(Math.max(plan.consult_count, countOf(prev.consult_used) ?? 0)),
            dietitian_total: String(
              Math.max(plan.dietitian_count, countOf(prev.dietitian_used) ?? 0),
            ),
          }
        : {}),
    }));
  };

  const review = (e) => {
    e.preventDefault();
    setError(null);
    if (blockedReason) return;
    setConfirming(true);
  };

  const save = async () => {
    setError(null);
    try {
      await edit.mutateAsync({ cardId: card.id, ...summary.body, reason: form.reason.trim() });
      setConfirming(false);
      onDone();
    } catch (err) {
      setError(errorOf(err, "The card could not be updated"));
    }
  };

  return (
    <form
      ref={formRef}
      className="bc-card bc-member__sell bc-member__form"
      onSubmit={review}
      aria-label="Edit membership card"
    >
      <h4 className="bc-card__heading">Edit card</h4>
      <label className="bc-field" htmlFor={`${id}-plan`}>
        <span className="bc-field__lbl">Plan</span>
        <select
          id={`${id}-plan`}
          className="bc-field__in"
          value={form.plan_id}
          disabled={plans.isLoading}
          onChange={(e) => choosePlan(e.target.value)}
        >
          {!planList.some((plan) => String(plan.id) === String(card.plan.id)) && (
            <option value={String(card.plan.id)}>{card.plan.name}</option>
          )}
          {planList.map((plan) => (
            <option key={plan.id} value={String(plan.id)}>
              {plan.name}
              {plan.is_active ? "" : " (not on sale)"}
            </option>
          ))}
        </select>
        {plans.isError && (
          <span className="bc-err">Plans could not be loaded — the plan can't be changed now.</span>
        )}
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
        {KINDS.map((kind) => (
          <CountGroup
            key={kind.key}
            id={id}
            card={card}
            kind={kind}
            form={form}
            problems={problems}
            set={set}
          />
        ))}
      </div>
      <fieldset className="bc-member__status bc-member__wide">
        <legend className="bc-field__lbl">Card status</legend>
        <label className="bc-member__radio">
          <input
            type="radio"
            name={`${id}-status`}
            checked={form.status === "active"}
            onChange={() => set("status")("active")}
          />
          <span>Active — can be used at the counter</span>
        </label>
        <label className="bc-member__radio">
          <input
            type="radio"
            name={`${id}-status`}
            checked={form.status === "cancelled"}
            onChange={() => set("status")("cancelled")}
          />
          <span>Cancelled — can't be used any more</span>
        </label>
      </fieldset>
      <label className="bc-field bc-member__wide" htmlFor={`${id}-reason`}>
        <span className="bc-field__lbl">
          Reason for the change <span aria-hidden="true">*</span>
        </span>
        <textarea
          id={`${id}-reason`}
          className="bc-field__in"
          rows={2}
          required
          maxLength={500}
          placeholder="e.g. Two extra consultations given as goodwill"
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
          disabled={Boolean(blockedReason) || edit.isPending}
          title={blockedReason ?? undefined}
          aria-describedby={blockedReason ? `${id}-blocked` : undefined}
        >
          Review changes
        </button>
      </div>
      {blockedReason && (
        <div id={`${id}-blocked`} className="bc-hint bc-member__wide">
          {blockedReason}
        </div>
      )}
      <ConfirmModal
        open={confirming}
        variant={cancelling ? "danger" : "primary"}
        title={`${cancelling ? "Cancel" : reactivating ? "Reactivate" : "Update"} card ${card.card_no}?`}
        confirmLabel={edit.isPending ? "Saving…" : cancelling ? "Cancel the card" : "Save changes"}
        cancelLabel="Go back"
        busy={edit.isPending}
        error={error}
        message={
          <div className="bc-edit-summary">
            <div>
              {card.holder.name}
              {card.holder.file_no ? ` (${card.holder.file_no})` : ""} · {card.card_no}
            </div>
            <ul>
              {summary.rows.map(([label, before, after]) => (
                <li key={label}>
                  {label}: {before} → <strong>{after}</strong>
                </li>
              ))}
            </ul>
            <div>
              After saving: {summary.consultLeft} consultation
              {summary.consultLeft === 1 ? "" : "s"} and {summary.dietitianLeft} dietitian visit
              {summary.dietitianLeft === 1 ? "" : "s"} left · {STATUS_TEXT[summary.status]}
            </div>
            {cancelling && (
              <div>
                <strong>The card can't be used at the counter after this.</strong> Uses already on
                bills stay as they are.
              </div>
            )}
            <div>Reason: {form.reason.trim()}</div>
          </div>
        }
        onConfirm={save}
        onCancel={() => setConfirming(false)}
      />
    </form>
  );
}
