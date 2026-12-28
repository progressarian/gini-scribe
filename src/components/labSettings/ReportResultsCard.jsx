import { useMemo } from "react";
import { useLabPrintFields, useSetFieldPrint } from "../../queries/hooks/useLabCatalog";
import LinkMatrix from "./LinkMatrix";

const PRINT = "print";
const COLUMNS = [{ id: PRINT, name: "Print on the lab report", head: "Print", asSwitch: true }];

const describe = (row, chosen) =>
  chosen.includes(PRINT)
    ? { tone: "chosen", label: "Prints", reason: row.where }
    : { tone: "missing", label: "Not printed", reason: row.where };

export default function ReportResultsCard() {
  const query = useLabPrintFields();
  const save = useSetFieldPrint();
  const rows = useMemo(
    () =>
      (query.data || []).map((field) => ({
        id: field.id,
        name: field.unit ? `${field.name} · ${field.unit}` : field.name,
        chosen: field.printOnReport ? [PRINT] : [],
        where: `In ${field.reports.join(", ")}`,
        note: field.calculated ? "Calculated" : null,
      })),
    [query.data],
  );
  return (
    <LinkMatrix
      title="Results on report"
      noun="result"
      missingText="turned off"
      hint="Turn a result off to keep it off every lab report, printed or automatic. The lab still fills it in and it stays saved. Reports already issued keep their saved PDF. Changes save straight away."
      rows={rows}
      columns={COLUMNS}
      query={query}
      onSave={(fieldId, chosen) =>
        save.mutateAsync({ fieldId, printOnReport: chosen.includes(PRINT) })
      }
      statusHead="On the report"
      describe={describe}
    />
  );
}
