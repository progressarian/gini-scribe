import { useEffect, useId, useState } from "react";
import { Plus, Pencil } from "lucide-react";
import StationDateFilter from "../StationDateFilter";
import DatePicker from "../../DatePicker.jsx";
import ConfirmModal from "../../ui/ConfirmModal";
import { longDay } from "../../billing/counter/CounterDate";
import HomeCollectDialog from "./HomeCollectDialog";
import { HistoryDialog, RefuseDialog } from "./HomePlanDialogs";
import {
  useHomePlan,
  useMarkHomeCollected,
  useOpenHomeVisit,
  usePatchHomePlan,
  useSetHomeCollectionDate,
  useSetHomeRefusal,
} from "../../../queries/hooks/useGiniflowLab";
import useAuthStore from "../../../stores/authStore";
import { CAPABILITIES as CAP, hasCapability } from "../../../../shared/permissions.js";
import { homeSampleText } from "../../../../shared/homeCollection.js";
import "./HomePlanPanel.css";

const errorText = (e, fallback) => e?.response?.data?.error || fallback;

const day = (value) => String(value || "").slice(0, 10);

const shiftDay = (iso, days) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

const stamp = (iso) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
        timeZone: "Asia/Kolkata",
      })
    : "";

function EditableText({ label, who, value, emptyText, addText, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value || "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const errorId = useId();

  const start = () => {
    setDraft(value || "");
    setError("");
    setEditing(true);
  };

  const cancel = () => {
    setEditing(false);
    setError("");
  };

  const save = async () => {
    if (draft.trim() === (value || "").trim()) {
      cancel();
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(draft.trim());
      setEditing(false);
    } catch (err) {
      setError(errorText(err, `Could not save the ${label.toLowerCase()}. Please try again.`));
    } finally {
      setSaving(false);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      save();
    }
  };

  if (!editing) {
    return value ? (
      <div className="hp-text">
        <p className="hp-text__value">{value}</p>
        <button
          type="button"
          className="hp-text__icon"
          aria-label={`Edit ${label.toLowerCase()} for ${who}`}
          title={`Edit ${label.toLowerCase()}`}
          onClick={start}
        >
          <Pencil size={13} aria-hidden="true" />
        </button>
      </div>
    ) : (
      <button
        type="button"
        className="hp-text__add"
        aria-label={`${addText} for ${who}`}
        onClick={start}
      >
        <Plus size={13} aria-hidden="true" />
        {addText}
        <span className="hp-text__empty">{emptyText}</span>
      </button>
    );
  }

  return (
    <form
      className="hp-text__form"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <textarea
        className="op-input hp-text__input"
        rows={2}
        maxLength={500}
        value={draft}
        disabled={saving}
        aria-label={`${label} for ${who}`}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
        autoFocus
        onKeyDown={onKeyDown}
        onChange={(e) => setDraft(e.target.value)}
      />
      {error ? (
        <small id={errorId} className="hp-text__error" role="alert">
          {error}
        </small>
      ) : null}
      <div className="hp-text__actions">
        <span className="hp-text__hint" title="Ctrl + Enter to save · Esc to cancel">
          Ctrl + Enter to save · Esc to cancel
        </span>
        <button type="button" className="st-btn st-btn-g" disabled={saving} onClick={cancel}>
          Cancel
        </button>
        <button type="submit" className="st-btn st-btn-grn" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}

function Status({ row }) {
  if (row.home_collection_refused_at) {
    return (
      <>
        <span className="sp sp-refused">Refused</span>
        <div className="op-sub">
          {[row.home_collection_refused_by, stamp(row.home_collection_refused_at)]
            .filter(Boolean)
            .join(" · ")}
        </div>
        {row.home_collection_refusal_reason ? (
          <div className="op-sub hp-reason">{row.home_collection_refusal_reason}</div>
        ) : null}
      </>
    );
  }
  if (row.sample?.site) {
    return (
      <>
        <span className="sp sp-ready">Collected</span>
        <div className="op-sub">{homeSampleText(row.sample)}</div>
      </>
    );
  }
  return <span className="sp sp-sample">Pending</span>;
}

function Appointment({ row, date }) {
  const plan = day(row.plan_date);
  const relation = plan === shiftDay(date, 1) ? "Next day" : plan === date ? "Same day" : null;
  return (
    <>
      <div className="hp-appt">
        <span>{plan ? longDay(plan) : "—"}</span>
        {relation ? <span className="hp-appt__tag">{relation}</span> : null}
      </div>
      <div className="op-sub">
        {[row.time_slot ? `Slot ${row.time_slot}` : "", row.doctor].filter(Boolean).join(" · ")}
      </div>
    </>
  );
}

function HomePlanRow({ row, date, today, canBill, canAudit, busy, actions }) {
  const collected = Boolean(row.sample?.site);
  const refused = Boolean(row.home_collection_refused_at);
  const isToday = date === today;
  const billable = date <= today;
  return (
    <tr role="row" className={refused ? "is-refused" : undefined}>
      <td role="cell" data-label="Patient">
        <div className="op-name">{row.name}</div>
        <div className="op-sub">{[row.file_no, row.phone].filter(Boolean).join(" · ")}</div>
      </td>
      <td role="cell" data-label="Address" className="hp-col-text">
        <EditableText
          label="Address"
          who={row.name}
          value={row.address}
          emptyText="No address on file"
          addText="Add address"
          onSave={(address) => actions.save(row, { address })}
        />
      </td>
      <td role="cell" data-label="Appointment">
        <Appointment row={row} date={date} />
      </td>
      <td role="cell" data-label="Patient prefers" className="hp-col-date">
        <DatePicker
          value={day(row.home_collection_date)}
          minDate={today}
          disabled={collected || refused}
          placeholder="Not set"
          ariaLabel={`Collection date the patient asked for, ${row.name}`}
          onChange={(value) => actions.prefer(row, value || null)}
        />
        <div className="op-sub">
          {row.home_collection_date && row.home_collection_date_by
            ? `Set by ${row.home_collection_date_by} · ${stamp(row.home_collection_date_at)}`
            : "Collect a day before the appointment"}
        </div>
      </td>
      <td role="cell" data-label="Remark" className="hp-col-text">
        <EditableText
          label="Remark"
          who={row.name}
          value={row.home_collection_note}
          emptyText="No instructions"
          addText="Add remark"
          onSave={(home_collection_note) => actions.save(row, { home_collection_note })}
        />
      </td>
      <td role="cell" data-label="Status">
        <Status row={row} />
      </td>
      <td role="cell" className="op-actions hp-actions">
        {collected ? (
          row.home_collected_at ? (
            <button
              type="button"
              className="st-btn st-btn-g"
              disabled={busy}
              onClick={() => actions.undoCollect(row)}
            >
              Undo collection
            </button>
          ) : null
        ) : (
          <button
            type="button"
            className="st-btn st-btn-grn"
            disabled={busy || refused || !isToday}
            title={
              refused
                ? "The patient refused home collection"
                : !isToday
                  ? "Samples are marked collected on the day they are taken"
                  : undefined
            }
            onClick={() => actions.collect(row)}
          >
            🏠 Collect
          </button>
        )}
        {canBill ? (
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={busy || !billable}
            title={billable ? undefined : "A bill can be made on the collection day"}
            onClick={() => actions.bill(row)}
          >
            Create bill
          </button>
        ) : null}
        {collected ? null : refused ? (
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={busy}
            onClick={() => actions.withdrawRefusal(row)}
          >
            Withdraw refusal
          </button>
        ) : (
          <button
            type="button"
            className="st-btn st-btn-red"
            disabled={busy}
            onClick={() => actions.refuse(row)}
          >
            Refused
          </button>
        )}
        {canAudit ? (
          <button type="button" className="hp-history-link" onClick={() => actions.history(row)}>
            History
          </button>
        ) : null}
      </td>
    </tr>
  );
}

export default function HomePlanPanel({ today, canBill, onBill, onToast }) {
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [collecting, setCollecting] = useState(null);
  const [collectError, setCollectError] = useState(null);
  const [refusing, setRefusing] = useState(null);
  const [refuseError, setRefuseError] = useState(null);
  const [undoing, setUndoing] = useState(null);
  const [historyFor, setHistoryFor] = useState(null);
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const canAudit = hasCapability(role, CAP.ADMIN);
  const { data, isLoading, isError, refetch } = useHomePlan({ date, q: debounced });
  const patch = usePatchHomePlan();
  const setPrefer = useSetHomeCollectionDate();
  const setRefusal = useSetHomeRefusal();
  const markCollected = useMarkHomeCollected();
  const openVisit = useOpenHomeVisit();
  const busy =
    setPrefer.isPending || setRefusal.isPending || markCollected.isPending || openVisit.isPending;

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(search), 250);
    return () => clearTimeout(timer);
  }, [search]);

  const run = async (promise, success, fallback) => {
    try {
      await promise;
      if (success) onToast(success);
      return true;
    } catch (err) {
      onToast(errorText(err, fallback));
      return false;
    }
  };

  const actions = {
    save: (row, fields) => patch.mutateAsync({ id: row.id, ...fields }),
    prefer: (row, value) =>
      run(
        setPrefer.mutateAsync({ id: row.id, date: value }),
        value
          ? `${row.name} will be collected on ${longDay(value)}`
          : `Preferred date cleared for ${row.name}`,
        "Could not save the preferred date. Please try again.",
      ),
    collect: (row) => {
      setCollectError(null);
      setCollecting(row);
    },
    undoCollect: (row) => setUndoing(row),
    refuse: (row) => {
      setRefuseError(null);
      setRefusing(row);
    },
    withdrawRefusal: (row) =>
      run(
        setRefusal.mutateAsync({ id: row.id, refused: false }),
        `Refusal withdrawn for ${row.name}`,
        "Could not withdraw the refusal. Please try again.",
      ),
    bill: async (row) => {
      if (row.visit_id) return onBill(row.visit_id, date);
      try {
        const { visitId } = await openVisit.mutateAsync({ id: row.id, date });
        return onBill(visitId, date);
      } catch (err) {
        return onToast(errorText(err, "Could not open the bill. Please try again."));
      }
    },
    history: (row) => setHistoryFor(row),
  };

  const confirmCollect = async ({ collectedAt }) => {
    try {
      await markCollected.mutateAsync({ id: collecting.id, collected: true, collectedAt });
      onToast(`🏠 ${collecting.name} — sample collected at home`);
      setCollecting(null);
    } catch (err) {
      setCollectError(errorText(err, "Could not save — nothing was recorded. Try again."));
    }
  };

  const confirmRefuse = async (reason) => {
    try {
      await setRefusal.mutateAsync({ id: refusing.id, refused: true, reason });
      onToast(`${refusing.name} marked as refused home collection`);
      setRefusing(null);
    } catch (err) {
      setRefuseError(errorText(err, "Could not save the refusal. Please try again."));
    }
  };

  const rows = data?.rows || [];
  const filtered = Boolean(debounced.trim());

  return (
    <section className="cx-panel hp-panel" aria-label="Home collections">
      <p className="op-intro">
        Samples are collected a day before the appointment. This list shows patients with an
        appointment on {longDay(shiftDay(date, 1))}, and anyone who asked to be collected on{" "}
        {longDay(date)}.
      </p>
      <div className="op-filters hp-filters">
        <StationDateFilter
          date={date === today ? "" : date}
          today={today}
          latest={null}
          label="Collection date"
          onDate={(next) => setDate(next || today)}
        />
        <input
          className="op-input"
          type="search"
          value={search}
          placeholder="Search by patient name, UHID or phone"
          aria-label="Search home collections"
          onChange={(e) => setSearch(e.target.value)}
        />
        {date !== today ? (
          <button type="button" className="st-btn st-btn-g" onClick={() => setDate(today)}>
            Back to today
          </button>
        ) : null}
      </div>

      {isLoading ? (
        <div className="empty-note">Loading home collections…</div>
      ) : isError ? (
        <div className="empty-note">
          Unable to load home collections. Please try again.{" "}
          <button type="button" className="st-btn st-btn-g" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      ) : !rows.length ? (
        <div className="empty-note">
          {filtered
            ? "No home collections match this search."
            : `No home collections to make on ${longDay(date)}.`}
        </div>
      ) : (
        <div className="ltablewrap">
          <table role="table" className="op-table op-cards hp-table" aria-label="Home collections">
            <colgroup>
              <col className="hp-w-patient" />
              <col className="hp-w-address" />
              <col className="hp-w-appt" />
              <col className="hp-w-date" />
              <col className="hp-w-remark" />
              <col className="hp-w-sample" />
              <col className="hp-w-action" />
            </colgroup>
            <thead role="rowgroup">
              <tr role="row">
                <th role="columnheader" scope="col">
                  Patient
                </th>
                <th role="columnheader" scope="col">
                  Address
                </th>
                <th role="columnheader" scope="col">
                  Appointment
                </th>
                <th role="columnheader" scope="col">
                  Patient prefers
                </th>
                <th role="columnheader" scope="col">
                  Remark
                </th>
                <th role="columnheader" scope="col">
                  Status
                </th>
                <th role="columnheader" scope="col">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {rows.map((row) => (
                <HomePlanRow
                  key={row.id}
                  row={row}
                  date={date}
                  today={today}
                  canBill={canBill}
                  canAudit={canAudit}
                  busy={busy}
                  actions={actions}
                />
              ))}
            </tbody>
          </table>
          {data?.truncated ? (
            <p className="op-sub">Showing the first {rows.length}. Search to narrow the list.</p>
          ) : null}
        </div>
      )}

      {collecting ? (
        <HomeCollectDialog
          target={{
            name: collecting.name,
            fileNo: collecting.file_no,
            tests: [],
            others: 0,
            unpaid: false,
          }}
          busy={markCollected.isPending}
          error={collectError}
          onHome={confirmCollect}
          onClose={() => setCollecting(null)}
        />
      ) : null}

      {refusing ? (
        <RefuseDialog
          row={refusing}
          busy={setRefusal.isPending}
          error={refuseError}
          onConfirm={confirmRefuse}
          onClose={() => setRefusing(null)}
        />
      ) : null}

      {historyFor ? <HistoryDialog row={historyFor} onClose={() => setHistoryFor(null)} /> : null}

      <ConfirmModal
        open={Boolean(undoing)}
        title="Undo the home collection?"
        variant="danger"
        confirmLabel="Undo collection"
        busy={markCollected.isPending}
        onCancel={() => setUndoing(null)}
        onConfirm={async () => {
          const ok = await run(
            markCollected.mutateAsync({ id: undoing.id, collected: false }),
            `Collection undone for ${undoing.name}`,
            "Could not undo the collection. Please try again.",
          );
          if (ok) setUndoing(null);
        }}
        message={
          undoing && (
            <>
              <strong>
                {undoing.name}
                {undoing.file_no ? ` · ${undoing.file_no}` : ""}
              </strong>
              <br />
              The patient goes back to Pending, and the lab will not see the sample as collected.
            </>
          )
        }
      />
    </section>
  );
}
