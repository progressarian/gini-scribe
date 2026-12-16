import { usePatientCreditNotes } from "../../../queries/hooks/usePharmacyAccounts";
import { inr, showDate } from "../../pharmacy/format";

export default function PharmacyDue({ patientId }) {
  const { data } = usePatientCreditNotes(patientId);
  if (!(Number(data?.due) > 0)) return null;
  return (
    <section className="bc-earlier" aria-label="Pharmacy due">
      <ul className="bc-earlier__list">
        <li className="bc-earlier__row">
          <span>
            Pharmacy due: <strong>{inr(data.due)}</strong>. Ask the patient to pay this at the
            pharmacy.
          </span>
        </li>
        {data.open_bills.map((bill) => (
          <li key={bill.id} className="bc-earlier__row">
            <span>
              Bill {bill.bill_no} of {showDate(bill.bill_date)}
            </span>
            <span>{inr(bill.due_amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
