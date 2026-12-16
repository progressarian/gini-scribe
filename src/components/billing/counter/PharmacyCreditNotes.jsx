import { usePatientCreditNotes } from "../../../queries/hooks/usePharmacyAccounts";
import { inr, showDate } from "../../pharmacy/format";
import { REFUND_MODE_LABEL } from "../../../../shared/pharmacyVocab";

const settledText = (note) =>
  [
    Number(note.refunded) > 0
      ? `${inr(note.refunded)} refunded by ${REFUND_MODE_LABEL[note.refund_mode] ?? "pharmacy"}`
      : "",
    Number(note.due_adjusted) > 0 ? `${inr(note.due_adjusted)} taken off the pharmacy due` : "",
  ]
    .filter(Boolean)
    .join(" · ");

export default function PharmacyCreditNotes({ patientId }) {
  const { data, isError, refetch } = usePatientCreditNotes(patientId);
  const notes = data?.notes ?? [];
  const balance = Number(data?.balance ?? 0);

  if (isError) {
    return (
      <div className="bc-err" role="alert">
        Pharmacy credit notes could not be loaded.{" "}
        <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
          Try again
        </button>
      </div>
    );
  }
  if (!data) return null;
  if (!notes.length && balance <= 0) {
    return Number(data.due) > 0 ? null : (
      <p className="bc-hint">No pharmacy dues or credit for this patient.</p>
    );
  }

  return (
    <section className="bc-card" aria-labelledby="bc-phcn-title">
      <h3 id="bc-phcn-title" className="bc-card__title">
        Pharmacy credit
      </h3>
      <p className="bc-hint">For information only. Pharmacy settles this.</p>
      <dl className="bc-pay__mini">
        <div>
          <dt>Pharmacy balance unused</dt>
          <dd>{inr(balance)}</dd>
        </div>
      </dl>
      {notes.length ? (
        <div className="bc-deposit__scroll">
          <table className="ltable" aria-label="Pharmacy credit notes">
            <thead>
              <tr>
                <th>Credit note</th>
                <th>Settled</th>
                <th className="bc-num">Amount</th>
              </tr>
            </thead>
            <tbody>
              {notes.map((note) => (
                <tr key={note.id}>
                  <td>
                    {note.bill_no}
                    <div className="bc-hint">
                      {showDate(note.bill_date)} · bill {note.original_bill_no}
                    </div>
                  </td>
                  <td>{settledText(note)}</td>
                  <td className="bc-num">{inr(note.net_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {data.total > notes.length ? (
        <p className="bc-hint">
          Showing the latest {notes.length} of {data.total} credit notes.
        </p>
      ) : null}
    </section>
  );
}
