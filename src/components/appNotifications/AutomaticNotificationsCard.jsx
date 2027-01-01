import { useState } from "react";
import { NOTIFICATION_CATEGORIES, categoryLabel } from "../../../shared/patientNotifications.js";
import useDebounced from "../../hooks/useDebounced";
import { useAutomaticNotifications } from "../../queries/hooks/useAppNotifications";
import { AppListEmpty, AppListError, AppListSkeleton } from "../billing/AppListStates";
import Dropdown from "../ui/Dropdown";
import InfoTip from "../ui/InfoTip.jsx";
import Pagination from "../ui/Pagination";
import SearchBox from "../ui/SearchBox";
import { whenText } from "./text";
import TableLoading from "../ui/TableLoading";

export default function AutomaticNotificationsCard() {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const search = useDebounced(q.trim(), 350);
  const { data, isLoading, isFetching, isError, refetch, isPlaceholderData } =
    useAutomaticNotifications({
      q: search || undefined,
      category: category || undefined,
      page,
      limit,
    });

  return (
    <div className="flow-card bill-stack">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Automatic notifications</h2>
        <InfoTip label="automatic notifications">
          What the system told each patient, such as a report being ready or a request being
          accepted.
        </InfoTip>
        <span className="fset__count">{data?.total ?? 0}</span>
      </div>
      <div className="appn-tools">
        <SearchBox
          alwaysOpen
          value={q}
          label="Search patients"
          placeholder="Name, file number or phone"
          onChange={(next) => {
            setQ(next);
            setPage(1);
          }}
        />
        <Dropdown
          ariaLabel="Category"
          value={category}
          options={[
            { value: "", label: "All categories" },
            ...NOTIFICATION_CATEGORIES.map(({ value, label }) => ({ value, label })),
          ]}
          onChange={(next) => {
            setCategory(next);
            setPage(1);
          }}
        />
      </div>
      {isLoading ? (
        <AppListSkeleton />
      ) : isError ? (
        <AppListError what="the notifications" onRetry={refetch} />
      ) : data.items.length ? (
        <div className="fset__scroll fset__scroll--wide disc-list">
          <TableLoading loading={isFetching} />
          <table className="flow-table" aria-label="Automatic notifications">
            <thead>
              <tr>
                <th>Patient</th>
                <th>Notification</th>
                <th>Category</th>
                <th>Time</th>
                <th>Read</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((n) => (
                <tr key={n.id}>
                  <td data-label="Patient">
                    <strong>{n.patient_name}</strong>
                    <div className="flow-muted">{n.file_no}</div>
                  </td>
                  <td data-label="Notification" className="appn-text">
                    <strong>{n.title}</strong>
                    <div className="flow-muted">{n.message}</div>
                  </td>
                  <td data-label="Category">{categoryLabel(n.category)}</td>
                  <td data-label="Time">{whenText(n.created_at)}</td>
                  <td data-label="Read">{n.read_at ? whenText(n.read_at) : "Not yet"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <AppListEmpty title="Nothing found">
          {search || category
            ? "Change the search or the category."
            : "Notifications will be listed here once patients get them."}
        </AppListEmpty>
      )}
      <Pagination
        page={page}
        pageSize={limit}
        total={data?.total ?? 0}
        onChange={setPage}
        onPageSizeChange={setLimit}
        disabled={isPlaceholderData}
        unit="notifications"
      />
    </div>
  );
}
