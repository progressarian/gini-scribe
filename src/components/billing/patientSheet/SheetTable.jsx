import { useMemo } from "react";
import { isSummed, SHEET_GROUPS, sheetColumns } from "../../../../shared/patientSheet";
import { fullDayLabel } from "../../../../shared/billingDashboardText";
import { money } from "../dashboard/dashboardText";
import PinnableTable from "../PinnableTable";
import AuditPill from "../audit/AuditPill";

function cellOf(column, cells) {
  const value = cells[column.key];
  if (column.type === "money") {
    if (!value && !column.strong) return "—";
    return column.strong ? <strong>{money(value)}</strong> : money(value);
  }
  if (column.key === "check" && value) {
    return <AuditPill tone={value === "OK" ? "ok" : "bad"}>{value}</AuditPill>;
  }
  if (value === undefined || value === null || value === "" || value === 0) return "—";
  if (column.type === "date") return fullDayLabel(value);
  if (column.type === "number") return value;
  return (
    <span className="psheet-text" title={value}>
      {value}
    </span>
  );
}

export default function SheetTable({ rows, total, pharmacy }) {
  const usedKey = total.used.join("|");
  const columns = useMemo(
    () =>
      sheetColumns(total.used, { pharmacy }).map((column) => ({
        ...column,
        header: column.label,
        group: SHEET_GROUPS[column.group],
        className: ["money", "number"].includes(column.type) ? "audit-num" : "audit-nowrap",
        cell: (row) => cellOf(column, row.cells),
      })),
    [usedKey, pharmacy],
  );
  const footer = (column) => {
    if (column.key === "bill_no") return "Grand Total";
    if (column.key === "patient_name")
      return `${total.count} ${total.count === 1 ? "patient visit" : "patient visits"}`;
    if (column.key === "check" || isSummed(column)) return cellOf(column, total.cells);
    return null;
  };
  return (
    <PinnableTable
      ariaLabel="OPD master sheet"
      className="audit-table psheet-table"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.row_key}
      storageKey="gini.billingPatientSheet.pins.v1"
      defaultPinned={["bill_no", "patient_name"]}
      footer={footer}
    />
  );
}
