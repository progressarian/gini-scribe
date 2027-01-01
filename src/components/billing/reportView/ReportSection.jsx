import { Link } from "react-router-dom";
import { ChevronRight, ChevronsDownUp, ChevronsUpDown, SearchX } from "lucide-react";
import Ico from "../../giniflow/Ico";
import InfoTip from "../../ui/InfoTip";
import LabSection, { LabEmpty } from "../../giniflow/lab/LabSection";
import { fromPaise } from "../format";
import { receptionBillHref } from "../counter/billHref";
import { NESTED_KEYS, NUMERIC, REPORT_ICON, TOTALLED } from "./reportDisplay";
import useRowTree from "./useRowTree";
import { tatDurationText } from "../../../../shared/labTat.js";
import { formatDateTime, formatDateText } from "../../../../shared/dateFormat.js";
import TableLoading from "../../ui/TableLoading";

const INDENT_PX = 18;
const CELL_PAD_PX = 14;
const TOGGLE_PX = 20;

const numberText = (value) => Number(value ?? 0).toLocaleString("en-IN");
const isMissing = (value) => value === null || value === undefined;

const CELL = {
  money: (value) => fromPaise(value),
  count: numberText,
  quantity: numberText,
  limit: (value) => (isMissing(value) ? "—" : value.toLocaleString("en-IN")),
  days: (value) => (isMissing(value) ? "—" : value),
  percent: (value) => (isMissing(value) ? "—" : `${value}%`),
  duration: tatDurationText,
  instant: (value) => formatDateTime(value),
  flag: (value) => (value ? <span className="brpt-over">Over</span> : ""),
  date: formatDateText,
  text: (value) => value ?? "",
  patient: (value) =>
    value ? (
      <Link className="brpt-open" to={receptionBillHref({ patient: value })}>
        Open at counter
      </Link>
    ) : (
      ""
    ),
};

function cellClass(column, value) {
  if (!NUMERIC.has(column.kind)) return undefined;
  return Number(value) === 0 ? "brpt-num is-zero" : "brpt-num";
}

function rowClass(depth, deepest) {
  if (!depth || depth >= deepest) return undefined;
  return depth === 1 ? "brpt-group" : "brpt-subgroup";
}

function RowToggle({ open, onToggle, children }) {
  return (
    <button type="button" className="brpt-toggle" aria-expanded={open} onClick={onToggle}>
      <span className={`brpt-toggle__chev${open ? " is-open" : ""}`}>
        <Ico as={ChevronRight} size={16} />
      </span>
      <span>{children}</span>
    </button>
  );
}

function ReportTable({ part, tree, loading }) {
  const deepest = Math.max(0, ...part.rows.map((row) => row.depth ?? 0));
  const labelKey = part.columns.find(
    (column) => column.kind === "text" && !NESTED_KEYS.has(column.key),
  )?.key;
  const shown = part.columns.filter((column) => !NESTED_KEYS.has(column.key));
  const indentOf = (column, { row, isParent }) => {
    if (!tree.nested || column.key !== labelKey) return undefined;
    const indent = (Math.max(row.depth ?? 1, 1) - 1) * INDENT_PX + CELL_PAD_PX;
    return { paddingLeft: `${indent + (isParent ? 0 : TOGGLE_PX)}px` };
  };
  const contentOf = (column, { row, id, isParent }) => {
    const content = CELL[column.kind](row[column.key]);
    if (!isParent || column.key !== labelKey) return content;
    return (
      <RowToggle open={tree.isOpen(id)} onToggle={() => tree.toggle(id)}>
        {content}
      </RowToggle>
    );
  };
  return (
    <div className="brpt-scroll" role="region" aria-label={`${part.title} table`} tabIndex={0}>
      <TableLoading loading={loading} />
      <table className="brpt-table" aria-label={part.title}>
        <thead>
          <tr>
            {shown.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={NUMERIC.has(column.kind) ? "brpt-num" : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {tree.visible.map((node) => (
            <tr key={node.index} className={rowClass(node.row.depth, deepest)}>
              {shown.map((column) => (
                <td
                  key={column.key}
                  className={cellClass(column, node.row[column.key])}
                  style={indentOf(column, node)}
                >
                  {contentOf(column, node)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {part.total ? (
          <tfoot>
            <tr>
              {shown.map((column, index) => (
                <td key={column.key} className={NUMERIC.has(column.kind) ? "brpt-num" : undefined}>
                  {index === 0
                    ? "Total"
                    : TOTALLED.has(column.kind)
                      ? CELL[column.kind](part.total[column.key])
                      : ""}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}

export default function ReportSection({ part, loading, icon, cleared, onClear }) {
  const tree = useRowTree(part.rows);
  const note = part.note ? <InfoTip label={part.title}>{part.note}</InfoTip> : null;
  const toggleAll = tree.nested ? (
    <button type="button" className="lab-stage__action" onClick={tree.toggleAll}>
      <Ico as={tree.anyOpen ? ChevronsDownUp : ChevronsUpDown} size={13} />
      {tree.anyOpen ? "Collapse all" : "Expand all"}
    </button>
  ) : null;
  return (
    <LabSection
      icon={icon ?? REPORT_ICON}
      tone="collected"
      title={part.title}
      count={part.count ?? part.row_count}
      action={
        note || toggleAll ? (
          <>
            {note}
            {toggleAll}
          </>
        ) : null
      }
    >
      {part.truncated ? (
        <p className="brpt-capped" role="status">
          Showing {part.rows.length.toLocaleString("en-IN")} of{" "}
          {part.row_count.toLocaleString("en-IN")} rows — download Excel for all.
        </p>
      ) : null}
      {part.rows.length ? (
        <ReportTable part={part} tree={tree} loading={loading} />
      ) : (
        <LabEmpty
          icon={SearchX}
          title="Nothing to show"
          action={cleared ? null : { label: "Clear filters", onClick: onClear }}
        >
          No records match these dates and filters.
        </LabEmpty>
      )}
    </LabSection>
  );
}
