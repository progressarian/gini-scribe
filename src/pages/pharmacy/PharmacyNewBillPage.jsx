import { useNavigate } from "react-router-dom";
import { ReceiptText } from "lucide-react";
import NewBillForm from "../../components/pharmacy/NewBillForm";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";

export default function PharmacyNewBillPage() {
  const navigate = useNavigate();
  return (
    <PharmacyShell
      icon={ReceiptText}
      title="New pharmacy bill"
      info="Choose the patient and sale type · medicines are added next"
      back={{ to: "/pharmacy/billing", label: "Pharmacy bills" }}
    >
      <NewBillForm
        onCancel={() => navigate("/pharmacy/billing")}
        onCreated={(bill) => navigate(`/pharmacy/billing/${bill.id}`, { replace: true })}
      />
    </PharmacyShell>
  );
}
