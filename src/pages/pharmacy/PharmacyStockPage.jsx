import { useState } from "react";
import { FileBarChart, FileSpreadsheet, Layers, ListChecks, Package, Plus } from "lucide-react";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasAnyCapability, hasCapability } from "../../../shared/permissions";
import BatchStockPanel from "../../components/pharmacy/BatchStockPanel";
import StockReportPanel from "../../components/pharmacy/StockReportPanel";
import StockListPanel from "../../components/pharmacy/StockListPanel";
import AddStockDialog from "../../components/pharmacy/AddStockDialog";
import StockImportDialog from "../../components/pharmacy/StockImportDialog";
import useUrlState from "../../hooks/useUrlState";
import PharmacyShell from "../../components/pharmacy/PharmacyShell";
import PharmacyTabs from "../../components/pharmacy/PharmacyTabs";

const TABS = [
  { key: "batches", icon: Layers, label: "Batch stock" },
  { key: "list", icon: ListChecks, label: "Stock list" },
  { key: "report", icon: FileBarChart, label: "Report" },
];

export default function PharmacyStockPage() {
  const role = useAuthStore((s) => s.currentDoctor?.role);
  const [tabParam, setTab] = useUrlState("tab", "batches");
  const tab = TABS.some((t) => t.key === tabParam) ? tabParam : "batches";
  const withCost = hasAnyCapability(role, [
    CAPABILITIES.PHARMACY_PURCHASE,
    CAPABILITIES.PHARMACY_MASTER,
  ]);
  const canAdjust = hasCapability(role, CAPABILITIES.PHARMACY_STOCK_ADJUST);
  const canLoadStock =
    hasCapability(role, CAPABILITIES.PHARMACY_PURCHASE) &&
    hasCapability(role, CAPABILITIES.PHARMACY_MASTER);
  const [dialog, setDialog] = useState(null);

  return (
    <PharmacyShell
      icon={Package}
      title="Pharmacy stock"
      info="Batch, expiry and rack for every medicine, by location"
      actions={
        canLoadStock ? (
          <>
            <button type="button" className="station-bar-btn" onClick={() => setDialog("import")}>
              <FileSpreadsheet size={15} aria-hidden="true" />
              Import stock (Excel)
            </button>
            <button
              type="button"
              className="station-bar-btn station-bar-btn--primary"
              onClick={() => setDialog("add")}
            >
              <Plus size={15} aria-hidden="true" />
              Add stock
            </button>
          </>
        ) : null
      }
    >
      {dialog === "add" ? <AddStockDialog onClose={() => setDialog(null)} /> : null}
      {dialog === "import" ? <StockImportDialog onClose={() => setDialog(null)} /> : null}

      <PharmacyTabs tabs={TABS} value={tab} onChange={setTab} label="Stock views" idPrefix="bst">
        {tab === "batches" ? (
          <BatchStockPanel withCost={withCost} canAdjust={canAdjust} />
        ) : tab === "list" ? (
          <StockListPanel withCost={withCost} />
        ) : (
          <StockReportPanel />
        )}
      </PharmacyTabs>
    </PharmacyShell>
  );
}
