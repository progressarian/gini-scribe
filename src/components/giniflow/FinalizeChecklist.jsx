import { finalizeChecklist } from "../../lib/finalizeChecklist";
import { fmtDate } from "../visit/helpers";
import "./finalizeChecklist.css";

function Group({ tone, title, items }) {
  if (!items.length) return null;
  return (
    <div className={`rxcheck-group rxcheck-${tone}`}>
      <h3>
        {title} ({items.length})
      </h3>
      <ul>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export default function FinalizeChecklist({ check, canFinalize, unsent }) {
  const { blockers, warnings } = finalizeChecklist(check, { canFinalize, unsent });
  const clear = !blockers.length && !warnings.length;

  return (
    <section className="rxcheck" aria-label="Pending before finalizing">
      <p className="rxcheck-summary">
        <strong>Draft — not finalized.</strong> {check.medicines} medicine
        {check.medicines === 1 ? "" : "s"} · {check.tests} test{check.tests === 1 ? "" : "s"}{" "}
        ordered · Next visit {check.nextVisitDate ? fmtDate(check.nextVisitDate) : "not set"}
        {check.nextVisitSuggested ? " (added to the prescription when you finalize)" : ""}
      </p>
      {clear && <p className="rxcheck-clear">✓ Nothing is pending.</p>}
      <Group tone="block" title="⛔ Fix before finalizing" items={blockers} />
      <Group tone="warn" title="⚠ Pending — please check" items={warnings} />
    </section>
  );
}
