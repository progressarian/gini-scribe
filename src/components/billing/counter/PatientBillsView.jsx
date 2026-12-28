import { useState } from "react";
import { usePatientBills } from "../../../queries/hooks/useBilling";
import { errorOf } from "../format";
import DepositPanel from "./DepositPanel";
import EarlierDues from "./EarlierDues";
import { ageSexText, patientIdText } from "./OtherPatients";
import PreviousBills, { listedInvoices } from "./PreviousBills";

export default function PatientBillsView({ patientId, pastDay, onOpenBill }) {
  const { data, error, isLoading, refetch } = usePatientBills(patientId);
  const [depositOpen, setDepositOpen] = useState(true);
  const patient = data?.patient;
  const bills = data?.bills || [];
  const openBill = (bill) => onOpenBill({ bill_id: bill.id, visit_id: bill.visit_id, patient });

  if (error && !data) {
    return (
      <div className="bc-err" role="alert">
        {errorOf(error, "This patient's bills could not be loaded")}{" "}
        <button type="button" className="bc-linkbtn" onClick={() => refetch()}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="bc-depositonly">
      <div className="bc-empty">
        <strong>
          {isLoading ? "Loading…" : [patient.name, ageSexText(patient)].filter(Boolean).join(" · ")}
        </strong>
        {patient && patientIdText(patient) ? <div>{patientIdText(patient)}</div> : null}
        {pastDay ? "No visit on this day" : "No visit on the floor today"}, so there is no new bill
        to open. Their earlier bills and deposit are below.
      </div>
      <EarlierDues patientId={patientId} onTakePayment={onOpenBill} />
      {data && !listedInvoices(bills).length ? (
        <div className="bc-empty">No bills have been made for this patient yet.</div>
      ) : (
        <PreviousBills
          bills={bills}
          patientName={patient?.name}
          title="All bills"
          openDrafts
          onOpen={openBill}
        />
      )}
      <DepositPanel
        key={`deposit-${patientId}`}
        patientId={patientId}
        patientName={patient?.name}
        patientFileNo={patient?.file_no}
        open={depositOpen}
        onToggle={() => setDepositOpen((was) => !was)}
      />
    </div>
  );
}
