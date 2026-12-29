import { Link } from "react-router-dom";
import { CAPABILITIES, hasCapability } from "../../../../../shared/permissions.js";
import useAuthStore from "../../../../stores/authStore";
import { receptionBillHref } from "../billHref";

const counterBillHref = (bill) =>
  receptionBillHref({
    ...(bill.visit_id ? { visit: bill.visit_id } : {}),
    bill: bill.id,
    date: bill.bill_date,
  });

export default function BillLink({ bill, draftText = "Draft" }) {
  const role = useAuthStore((state) => state.currentDoctor?.role);
  const name = bill.bill_no ?? draftText;
  const pharmacy = bill.source === "pharmacy";
  if (pharmacy && !hasCapability(role, CAPABILITIES.PHARMACY_BILL)) return <span>{name}</span>;
  return (
    <Link
      className="shc-billlink"
      to={pharmacy ? `/pharmacy/billing/${bill.id}` : counterBillHref(bill)}
      aria-label={`Open bill ${name}`}
      title={`Open bill ${name}`}
    >
      {name}
    </Link>
  );
}
