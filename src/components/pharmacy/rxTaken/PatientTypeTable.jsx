import { RX_PATIENT_TYPE_LABEL } from "../../../../shared/pharmacyVocab";
import { inr } from "../format";
import { count, decided, share } from "./rxTakenText";

export default function PatientTypeTable({ rows }) {
  return (
    <div className="fset__scroll">
      <table className="flow-table phs-table" aria-label="New and existing patients">
        <thead>
          <tr>
            <th>Patients</th>
            <th className="phs-num">Prescriptions</th>
            <th className="phs-num">Took</th>
            <th className="phs-num">Did not take</th>
            <th className="phs-num">Still waiting</th>
            <th className="phs-num">Took %</th>
            <th className="phs-num">Billed</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.patient_type}>
              <td data-label="Patients">
                <span className="phs-item">{RX_PATIENT_TYPE_LABEL[row.patient_type]}</span>
                <span className="phs-meta">
                  {row.patient_type === "new" ? "First visit" : "More than 1 visit"}
                </span>
              </td>
              <td data-label="Prescriptions" className="phs-num">
                {count(row.prescriptions)}
              </td>
              <td data-label="Took" className="phs-num">
                {count(row.taken)}
              </td>
              <td data-label="Did not take" className="phs-num">
                {count(row.not_taken)}
              </td>
              <td data-label="Still waiting" className="phs-num">
                {count(row.waiting)}
              </td>
              <td data-label="Took %" className="phs-num">
                {share(row.taken, decided(row))}
              </td>
              <td data-label="Billed" className="phs-num">
                {inr(row.amount)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
