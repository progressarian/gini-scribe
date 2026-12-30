import { fromPaise } from "../format";
import { doctorLabel } from "../../../../shared/labOnly.js";
import { formatDate } from "../../../../shared/dateFormat.js";

export function BillCell({ row }) {
  return (
    <>
      <strong>{row.bill_no}</strong>
      <div className="blist-sub">{formatDate(row.bill_date)}</div>
    </>
  );
}

export function PatientCell({ row }) {
  return (
    <>
      <strong>{row.patient_name}</strong>
      <div className="blist-sub">
        {[row.uhid, row.referral_no ? `Referral ${row.referral_no}` : null]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </>
  );
}

export function CategoryCell({ row }) {
  return (
    <>
      {row.category_label ?? "—"}
      <div className="blist-sub">
        {[doctorLabel(row.doctor_name), row.bill_codes.length ? row.bill_codes.join(", ") : null]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </>
  );
}

export function ClaimCell({ row }) {
  return (
    <>
      <strong>{fromPaise(row.claim)}</strong>
      {row.credited ? (
        <div className="blist-sub">
          {fromPaise(row.billed_claim)} less {fromPaise(row.credited)} credited
        </div>
      ) : null}
    </>
  );
}
