import LoadingRows from "../../components/giniflow/LoadingRows";
import Pagination from "../../components/ui/Pagination";
import { formatDateTime, formatDate } from "../../../shared/dateFormat.js";
import TableLoading from "../../components/ui/TableLoading";

export default function PrivacyTable({
  query,
  columns,
  label,
  unit,
  page,
  pageSize,
  onPage,
  onPageSize,
  filtered,
  onClear,
  empty,
  children,
}) {
  const { data, isPending, isError, isFetching, refetch } = query;
  if (isPending) return <LoadingRows label="Loading the list…" type="table" rows={6} />;
  if (isError) {
    return (
      <div className="priv__note" role="alert">
        Unable to load {unit}. Please try again.{" "}
        <button
          type="button"
          className="flow-btn flow-btn-ghost flow-btn-mini"
          onClick={() => refetch()}
        >
          Try again
        </button>
      </div>
    );
  }
  if (!data.data.length) {
    return (
      <div className="priv__note">
        {filtered ? `No ${unit} match the current filters. ` : empty}
        {filtered && (
          <button type="button" className="flow-btn flow-btn-ghost flow-btn-mini" onClick={onClear}>
            Clear filters
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="priv__scroll" tabIndex={0} role="region" aria-label={label}>
        <TableLoading loading={isFetching} />
        <table className="priv__table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c} scope="col">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{data.data.map(children)}</tbody>
        </table>
      </div>
      <Pagination
        page={page}
        pageSize={pageSize}
        total={data.total}
        onChange={onPage}
        onPageSizeChange={onPageSize}
        disabled={isFetching}
        unit={unit}
      />
    </>
  );
}

export const whenText = (at) => formatDateTime(at);

export const dayText = (day) => formatDate(day);
