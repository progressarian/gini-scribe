import { useState } from "react";
import { useStartBillEdit } from "../../../queries/hooks/useBilling";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../../shared/permissions";
import { errorOf } from "../format";

export default function useEditFinalBill({ bill, onBill }) {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const startEdit = useStartBillEdit();
  const [error, setError] = useState(null);

  const start = async () => {
    setError(null);
    try {
      onBill(
        await startEdit.mutateAsync({
          billId: bill.id,
          visitId: bill.visit_id,
          version: bill.version,
        }),
      );
      return true;
    } catch (e) {
      setError(errorOf(e, "This bill could not be opened for editing"));
      return false;
    }
  };

  return {
    allowed:
      hasCapability(role, CAPABILITIES.BILLING_EDIT_FINAL) &&
      bill.status === "final" &&
      bill.bill_type === "invoice" &&
      !bill.editing,
    start,
    starting: startEdit.isPending,
    error,
  };
}
