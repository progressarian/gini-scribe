import { useState } from "react";
import { appPageLabel, categoryLabel } from "../../../shared/patientNotifications.js";
import {
  isInProgress,
  useAudienceOptions,
  useCampaigns,
  useCancelCampaign,
} from "../../queries/hooks/useAppNotifications";
import { toast } from "../../stores/uiStore";
import { AppListEmpty, AppListError, AppListSkeleton } from "../billing/AppListStates";
import { requestErrorOf } from "../billing/format";
import ConfirmModal from "../ui/ConfirmModal";
import InfoTip from "../ui/InfoTip.jsx";
import Pagination from "../ui/Pagination";
import { audienceText } from "./audience";
import { whenText } from "./text";
import TableLoading from "../ui/TableLoading";

const STATUS = {
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  cancelled: "Cancelled",
  failed: "Not sent",
};
const statusText = (c) =>
  c.status === "scheduled" && isInProgress(c) ? "Waiting" : STATUS[c.status];

export default function MessageHistoryCard() {
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(25);
  const [cancelling, setCancelling] = useState(null);
  const { data, isLoading, isFetching, isError, refetch, isPlaceholderData } = useCampaigns({
    page,
    limit,
  });
  const { data: options } = useAudienceOptions();
  const cancel = useCancelCampaign();

  const confirmCancel = async () => {
    try {
      await cancel.mutateAsync(cancelling.id);
      toast("Message cancelled", "success");
    } catch (e) {
      toast(requestErrorOf(e, "Could not cancel the message"), "error", 7000);
    }
    setCancelling(null);
  };

  return (
    <div className="flow-card bill-stack">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Message history</h2>
        <InfoTip label="message history">
          Messages staff sent to app patients. A scheduled message can be cancelled until it starts.
        </InfoTip>
        <span className="fset__count">{data?.total ?? 0}</span>
      </div>
      {isLoading ? (
        <AppListSkeleton />
      ) : isError ? (
        <AppListError what="the messages" onRetry={refetch} />
      ) : data.items.length ? (
        <div className="fset__scroll fset__scroll--wide disc-list">
          <TableLoading loading={isFetching} />
          <table className="flow-table" aria-label="Messages sent">
            <thead>
              <tr>
                <th>Message</th>
                <th>Who</th>
                <th>Status</th>
                <th>Patients</th>
                <th>Phone alerts</th>
                <th>Read</th>
                <th>By</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((c) => (
                <tr key={c.id}>
                  <td data-label="Message" className="appn-text">
                    <strong>{c.title}</strong>
                    <div className="flow-muted">{c.message}</div>
                    <div className="flow-muted">
                      {categoryLabel(c.category)}
                      {c.open_page ? ` · Opens ${appPageLabel(c.open_page)}` : ""}
                    </div>
                  </td>
                  <td data-label="Who" className="appn-text">
                    {audienceText(c.filters, options)}
                  </td>
                  <td data-label="Status">
                    <span className={`appn-status appn-status--${c.status}`}>{statusText(c)}</span>
                    <div className="flow-muted">{whenText(c.finished_at ?? c.scheduled_at)}</div>
                    {c.status_note ? <div className="flow-muted">{c.status_note}</div> : null}
                    {c.status === "scheduled" ? (
                      <button
                        type="button"
                        className="flow-btn flow-btn-ghost flow-btn-mini"
                        aria-label={`Cancel ${c.title}`}
                        onClick={() => setCancelling(c)}
                      >
                        Cancel
                      </button>
                    ) : null}
                  </td>
                  <td data-label="Patients">{c.recipient_count}</td>
                  <td data-label="Phone alerts">{c.alert_count}</td>
                  <td data-label="Read">{c.read_count}</td>
                  <td data-label="By">{c.created_by_name ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <AppListEmpty title="No messages yet">Messages you send will be listed here.</AppListEmpty>
      )}
      <Pagination
        page={page}
        pageSize={limit}
        total={data?.total ?? 0}
        onChange={setPage}
        onPageSizeChange={setLimit}
        disabled={isPlaceholderData}
        unit="messages"
      />
      <ConfirmModal
        open={Boolean(cancelling)}
        title="Cancel this message?"
        message={cancelling ? `"${cancelling.title}" will not be sent.` : null}
        confirmLabel="Cancel message"
        cancelLabel="Keep it"
        busy={cancel.isPending}
        onConfirm={confirmCancel}
        onCancel={() => setCancelling(null)}
      />
    </div>
  );
}
