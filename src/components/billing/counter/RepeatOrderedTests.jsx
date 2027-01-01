import { useState } from "react";
import { useAddBillLine } from "../../../queries/hooks/useBilling";
import { errorOf } from "../format";
import BillAgainDialog from "./BillAgainDialog";
import { requestStatusText } from "./lineText";

const OPEN = ["pending", "approved", "rejected"];

export default function RepeatOrderedTests({ requests, bill, onBill }) {
  const addLine = useAddBillLine();
  const [error, setError] = useState(null);
  const [asking, setAsking] = useState(null);
  const open = (requests || []).filter((request) => OPEN.includes(request.status));
  if (!open.length) return null;

  const add = async (request) => {
    setError(null);
    try {
      onBill(
        await addLine.mutateAsync({
          billId: bill.id,
          visitId: bill.visit_id,
          item_id: request.item.id,
          ...(request.usable ? { repeat_request_id: request.id } : { bill_again: true }),
        }),
      );
      setAsking(null);
    } catch (e) {
      setError(errorOf(e, "That test could not be added"));
    }
  };

  return (
    <section className="bc-card" aria-label="Tests ordered again today">
      <h3 className="bc-card__title">
        Ordered again — already billed today<span className="grp-split">{open.length}</span>
      </h3>
      <div className="bc-hint">
        These tests were already paid earlier today and the doctor ordered them again. Add each one
        that is being done again; the patient is charged for it again.
      </div>
      <ul className="bc-results">
        {open.map((request) => (
          <li key={request.id} className="bc-result">
            <span className="bc-result__name">{request.item?.name}</span>
            <span className="bc-result__meta">
              {request.reason}
              {request.requested_by?.name && !request.reason?.includes(request.requested_by.name)
                ? ` · asked by ${request.requested_by.name}`
                : ""}
              {request.status !== "pending" && (
                <>
                  {" · "}
                  <strong>{requestStatusText(request.status)}</strong>
                </>
              )}
              {request.decision_note ? ` · ${request.decision_note}` : ""}
            </span>
            {(request.usable || request.status === "pending") && request.item && (
              <button
                type="button"
                className="st-btn st-btn-grn"
                disabled={addLine.isPending || bill.status !== "draft"}
                onClick={() => {
                  setError(null);
                  if (request.usable) add(request);
                  else setAsking(request);
                }}
              >
                Add to bill
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && !asking && <div className="bc-err">{error}</div>}
      <BillAgainDialog
        name={asking?.item.name}
        warning={asking?.reason}
        patientName={bill.patient?.name}
        busy={addLine.isPending}
        error={error}
        onConfirm={() => add(asking)}
        onCancel={() => {
          setAsking(null);
          setError(null);
        }}
      />
    </section>
  );
}
