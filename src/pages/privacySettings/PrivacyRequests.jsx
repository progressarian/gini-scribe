import { useState } from "react";
import Dropdown from "../../components/ui/Dropdown";
import SearchBox from "../../components/ui/SearchBox";
import { usePrivacyRequests } from "../../queries/hooks/usePrivacy";
import { REQUEST_KINDS, REQUEST_STATUSES, labelIn } from "../../../shared/privacyRequests";
import NewRequestDialog from "./NewRequestDialog";
import PrivacyTable, { dayText } from "./PrivacyTable";
import RequestDialog from "./RequestDialog";
import useDebounced from "../../hooks/useDebounced";
import useListState from "./useListState";

const BLANK = { q: "", status: "pending" };
const COLUMNS = ["Patient", "Request", "Status", "Due", ""];
const STATUS_OPTIONS = [
  { value: "pending", label: "Not finished" },
  ...REQUEST_STATUSES,
  { value: "", label: "All statuses" },
];

export default function PrivacyRequests() {
  const list = useListState(BLANK);
  const { filters, setFilter, page, pageSize } = list;
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState(null);
  const q = useDebounced(filters.q.trim());
  const query = usePrivacyRequests({ ...filters, q, page, limit: pageSize });

  return (
    <div className="flow-card">
      <div className="priv__head">
        <h2 className="priv__title">Patient requests</h2>
        <button type="button" className="flow-btn flow-btn-primary" onClick={() => setAdding(true)}>
          New request
        </button>
      </div>
      <p className="priv__note">
        Log every patient request about their data here. The privacy notice promises an answer
        within 30 days. Closing a request does not change or delete any record by itself.
      </p>
      <div className="priv__filters">
        <SearchBox
          alwaysOpen
          value={filters.q}
          onChange={(v) => setFilter("q", v)}
          label="Search requests"
          placeholder="Patient name, file no or phone"
        />
        <Dropdown
          value={filters.status}
          options={STATUS_OPTIONS}
          onChange={(v) => setFilter("status", v)}
          ariaLabel="Request status"
        />
      </div>
      <PrivacyTable
        query={query}
        columns={COLUMNS}
        label="Patient privacy requests"
        unit="requests"
        page={page}
        pageSize={pageSize}
        onPage={list.setPage}
        onPageSize={list.setPageSize}
        filtered={list.filtered}
        onClear={list.clear}
        empty="No requests are waiting."
      >
        {(row) => (
          <tr key={row.id}>
            <td>
              {row.patient_name || `Patient #${row.patient_id}`}
              <span className="priv__sub">{row.file_no}</span>
            </td>
            <td>{labelIn(REQUEST_KINDS, row.kind)}</td>
            <td>{labelIn(REQUEST_STATUSES, row.status)}</td>
            <td>
              {dayText(row.due_on)}
              {row.overdue && <span className="priv__overdue">Overdue</span>}
            </td>
            <td>
              <button
                type="button"
                className="flow-btn flow-btn-ghost flow-btn-mini"
                onClick={() => setOpenId(row.id)}
                aria-label={`Open request for ${row.patient_name || row.patient_id}`}
              >
                Open
              </button>
            </td>
          </tr>
        )}
      </PrivacyTable>
      {adding && <NewRequestDialog onClose={() => setAdding(false)} />}
      {openId && <RequestDialog id={openId} onClose={() => setOpenId(null)} />}
    </div>
  );
}
