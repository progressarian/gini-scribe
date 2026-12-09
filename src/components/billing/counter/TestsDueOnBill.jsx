import { useVisitTestsDue } from "../../../queries/hooks/useBilling";
import { lastDoneText } from "../../../lib/testsDueText.js";

export default function TestsDueOnBill({ bill }) {
  const lineSignature = (bill?.lines || []).map((line) => line.id).join(",");
  const { data } = useVisitTestsDue(bill?.visit_id, lineSignature);
  const due = data?.due || [];
  if (!due.length) return null;

  return (
    <section className="bc-card" aria-label="Yearly tests due, not on this bill">
      <h3 className="bc-card__title">
        Tests due — not on this bill<span className="grp-split">{due.length}</span>
      </h3>
      <div className="bc-hint">
        These tests are past their repeat interval and nobody has ordered or declined them for this
        visit. Ask the patient, and add the ones they will take to the bill.
      </div>
      <ul className="bc-results">
        {due.map((test) => (
          <li key={test.key} className="bc-result">
            <span className="bc-result__name">{test.label}</span>
            <span className="bc-result__meta">{lastDoneText(test, data.visitDate)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
