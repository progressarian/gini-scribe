import { errorText } from "../../lib/errorText";
import { CalendarCheck2, SearchX, TriangleAlert } from "lucide-react";
import Pagination from "../ui/Pagination";
import LoadingRows from "../giniflow/LoadingRows";
import LabSection, { LabEmpty } from "../giniflow/lab/LabSection";
import RequestFilters from "./RequestFilters";
import DayGroups, { OlderWaiting } from "./DayGroups";
import TableLoading from "../ui/TableLoading";
import "../../styles/flow.css";
import "../../pages/flow/FlowSettings.css";
import "../../pages/billing/billing.css";
import "../../pages/billing/billingUi.css";
import "../giniflow/lab/labRoom.css";
import "../giniflow/cancelRequests.css";
import "../../pages/billing/deskRequests.css";
import "./deskRequestsInbox.css";

export default function RequestPanel({
  icon,
  title,
  count,
  tone,
  noun,
  tableLabel,
  columns,
  list,
  loading = list.isLoading,
  pageSize,
  onPage,
  filters,
  statuses,
  kinds,
  searchPlaceholder,
  emptyTitle,
  emptyText,
  renderRow,
  children,
}) {
  const rows = list.data?.rows ?? [];
  const clear = () => {
    filters.reset();
    onPage(1);
  };

  return (
    <div className="flow-root fset bill-ui bill-ui--brand dreq-page">
      <LabSection
        icon={icon}
        title={title}
        count={count}
        tone={tone}
        className="dreq-card bill-stack"
      >
        <div className="dreq-tools">
          <RequestFilters
            filters={filters}
            statuses={statuses}
            kinds={kinds}
            searchPlaceholder={searchPlaceholder}
            onChange={() => onPage(1)}
          />
          <OlderWaiting
            count={list.data?.olderWaiting ?? 0}
            onShow={() => {
              filters.set({ status: "pending", from: "", to: "" });
              onPage(1);
            }}
          />
        </div>
        {loading ? (
          <LoadingRows className="dreq-loading" label={`Loading ${noun}`} />
        ) : list.isError ? (
          <div role="alert">
            <LabEmpty
              icon={TriangleAlert}
              title={`Unable to load ${noun}.`}
              action={{ label: "Try again", onClick: () => list.refetch() }}
            >
              {errorText(list.error)}
            </LabEmpty>
          </div>
        ) : rows.length ? (
          <>
            <div className="fset__scroll fset__scroll--wide">
              <TableLoading loading={list.isFetching} />
              <table className="flow-table" aria-label={tableLabel}>
                <thead>
                  <tr>
                    {columns.map((column) => (
                      <th key={column.label} scope="col" className={column.className}>
                        {column.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <DayGroups
                    rows={rows}
                    days={list.data.days}
                    columns={columns.length}
                    renderRow={renderRow}
                  />
                </tbody>
              </table>
            </div>
            <Pagination
              page={list.data.page}
              pageSize={pageSize}
              total={list.data.total}
              onChange={onPage}
              disabled={list.isFetching}
              unit="requests"
            />
          </>
        ) : filters.isDefault ? (
          <LabEmpty icon={CalendarCheck2} title={emptyTitle}>
            {emptyText}
          </LabEmpty>
        ) : (
          <LabEmpty
            icon={SearchX}
            title="No requests match these filters."
            action={{ label: "Clear filters", onClick: clear }}
          />
        )}
      </LabSection>
      {children}
    </div>
  );
}
