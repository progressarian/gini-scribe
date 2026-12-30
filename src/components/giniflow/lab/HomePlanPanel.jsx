import { useEffect, useId, useState } from "react";
import {
  Ban,
  CircleCheck,
  House,
  Layers,
  Pencil,
  Plus,
  Receipt,
  SearchX,
  TriangleAlert,
} from "lucide-react";
import Ico from "../Ico";
import LoadingRows from "../LoadingRows";
import StationDateFilter from "../StationDateFilter";
import HomeCollectionDatePicker from "../HomeCollectionDatePicker.jsx";
import ConfirmModal from "../../ui/ConfirmModal";
import InfoTip from "../../ui/InfoTip";
import SearchBox from "../../ui/SearchBox";
import ToggleSwitch from "../../ui/ToggleSwitch";
import { longDay } from "../../billing/counter/CounterDate";
import HomeCollectDialog from "./HomeCollectDialog";
import LabSection, { LabEmpty } from "./LabSection";
import { FilterTiles } from "./LabStageTiles";
import { PatientRow } from "./LabCards";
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
import { plainLabel } from "./labDisplay";
import AppDateFlag from "../../requests/AppDateFlag";
import { useAppDateRequests } from "../../../queries/hooks/useDateRequests";
import "./HomePlanPanel.css";
import TextArea from "../../ui/TextArea.jsx";
import { doctorLabel } from "../../../../shared/labOnly.js";

const errorText = (e, fallback) => e?.response?.data?.error || fallback;

const day = (value) => String(value || "").slice(0, 10);

const shiftDay = (iso, days) => {
  const at = new Date(`${iso}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

const SHORT_DAY = new Intl.DateTimeFormat("en-IN", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const shortDay = (iso) => SHORT_DAY.format(new Date(`${iso}T00:00:00Z`));

const STATES = [
  {
    key: "pending",
    label: "Pending",
    sub: "not collected yet",
    title: "To collect at home",
    icon: House,
    tone: "pending",
  },
  {
    key: "collected",
    label: "Collected",
    sub: "sample taken",
    title: "Collected",
    icon: CircleCheck,
    tone: "reported",
  },
  {
    key: "refused",
    label: "Refused",
    sub: "by the patient",
    title: "Refused",
    icon: Ban,
    tone: "refused",
  },
];

const ALL_TILE = { key: "all", label: "All", sub: "on this list", icon: Layers, tone: "all" };

const stateOf = (row) =>
  row.home_collection_refused_at ? "refused" : row.sample?.site ? "collected" : "pending";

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
      <TextArea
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
        <span className="hp-note">
          {[row.home_collection_refused_by, stamp(row.home_collection_refused_at)]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {row.home_collection_refusal_reason ? (
          <span className="hp-note hp-reason">{row.home_collection_refusal_reason}</span>
        ) : null}
      </>
    );
  }
  if (row.sample?.site) {
    return (
      <>
        <span className="sp sp-done">Collected</span>
        <span className="hp-note">{plainLabel(homeSampleText(row.sample))}</span>
      </>
    );
  }
  return <span className="sp sp-ready">Pending</span>;
}

function Field({ label, children }) {
  return (
    <div className="hp-field">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Appointment({ row, date }) {
  const plan = day(row.plan_date);
  const collectOn = day(row.collection_date);
  const relation = plan === shiftDay(date, 1) ? "Next day" : plan === date ? "Same day" : null;
  return (
    <div>
      <div className="hp-appt">
        <time dateTime={plan || undefined} title={plan ? longDay(plan) : undefined}>
          {plan ? shortDay(plan) : "—"}
        </time>
        {relation ? <span className="hp-appt__tag">{relation}</span> : null}
      </div>
      <div className="op-sub">
        {[row.time_slot, doctorLabel(row.doctor)].filter(Boolean).join(" · ") || "No slot booked"}
      </div>
      {collectOn ? (
        <div className="hp-collect-on">
          Collect <time dateTime={collectOn}>{shortDay(collectOn)}</time>
        </div>
      ) : null}
    </div>
  );
}

function HomePlanRow({ row, date, today, searching, canBill, canAudit, busy, actions, appDates }) {
  const collected = Boolean(row.sample?.site);
  const refused = Boolean(row.home_collection_refused_at);
  const isToday = date === today && (!searching || day(row.collection_date) <= today);
  const billable = date <= today;
  return (
    <PatientRow
      row={{ patientId: row.patient_id, name: row.name, fileNo: row.file_no }}
      tags={
        row.phone ? (
          <a className="hp-phone" href={`tel:${row.phone}`}>
            {row.phone}
          </a>
        ) : null
      }
      meta={[]}
      side={
        <>
          <Status row={row} />
          <div className="lab-pt__acts">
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
                <Ico as={House} /> Collect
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
                <Ico as={Receipt} /> Create bill
              </button>
            ) : null}
          </div>
          <div className="hp-more">
            {collected ? null : refused ? (
              <button
                type="button"
                className="hp-link"
                disabled={busy}
                onClick={() => actions.withdrawRefusal(row)}
              >
                Withdraw refusal
              </button>
            ) : (
              <button
                type="button"
                className="hp-link hp-link--danger"
                disabled={busy}
                onClick={() => actions.refuse(row)}
              >
                Refused
              </button>
            )}
            {canAudit ? (
              <button type="button" className="hp-link" onClick={() => actions.history(row)}>
                History
              </button>
            ) : null}
          </div>
        </>
      }
    >
      <dl className="hp-fields">
        <Field label="Appointment">
          <Appointment row={row} date={date} />
        </Field>
        <Field label="Patient prefers">
          <HomeCollectionDatePicker
            value={day(row.home_collection_date)}
            patientId={row.patient_id}
            disabled={collected || refused || busy}
            label={`Collection date the patient asked for, ${row.name}`}
            onChange={(value) => actions.prefer(row, value || null)}
          />
          {row.home_collection_date && row.home_collection_date_by ? (
            <div className="op-sub">
              Set by {row.home_collection_date_by} · {stamp(row.home_collection_date_at)}
            </div>
          ) : null}
          <AppDateFlag
            pending={collected || refused ? null : appDates.pending.get(row.patient_id)}
            approved={
              !!row.home_collection_date &&
              appDates.approved.get(row.patient_id)?.requested_date ===
                day(row.home_collection_date)
            }
          />
        </Field>
        <Field label="Address">
          <EditableText
            label="Address"
            who={row.name}
            value={row.address}
            emptyText="No address on file"
            addText="Add address"
            onSave={(address) => actions.save(row, { address })}
          />
        </Field>
        <Field label="Remark">
          <EditableText
            label="Remark"
            who={row.name}
            value={row.home_collection_note}
            emptyText="No instructions"
            addText="Add remark"
            onSave={(home_collection_note) => actions.save(row, { home_collection_note })}
          />
        </Field>
      </dl>
    </PatientRow>
  );
}

const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "");

// initialDate lets a link open the plan on one day, as the lab's Requests view
// does after approving a home collection from the app.
export default function HomePlanPanel({ today, canBill, onBill, onToast, initialDate = null }) {
  const [date, setDate] = useState(isDay(initialDate) ? initialDate : today);
  const appDates = useAppDateRequests("lab", "patient_id");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [sameDay, setSameDay] = useState(false);
  const [state, setState] = useState("all");
  const [collecting, setCollecting] = useState(null);
  const [collectError, setCollectError] = useState(null);
  const [refusing, setRefusing] = useState(null);
  const [refuseError, setRefuseError] = useState(null);
  const [undoing, setUndoing] = useState(null);
  const [historyFor, setHistoryFor] = useState(null);
  const role = useAuthStore((st) => st.currentDoctor?.role);
  const canAudit = hasCapability(role, CAP.ADMIN);
  const { data, isLoading, isPlaceholderData, isError, refetch } = useHomePlan({
    date,
    q: debounced,
    sameDay,
  });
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
      onToast(`${collecting.name} — sample collected at home`);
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

  const waiting = isLoading || isPlaceholderData;
  const rows = (!waiting && data?.rows) || [];
  const filtered = Boolean(debounced.trim());
  const searching = !waiting && Boolean(data?.searching);
  const grouped = STATES.map((item) => ({
    ...item,
    rows: rows.filter((row) => stateOf(row) === item.key),
  }));
  const counts = Object.fromEntries(grouped.map((item) => [item.key, item.rows.length]));
  const sections = grouped.filter(
    (item) => item.rows.length && (state === "all" || state === item.key),
  );

  return (
    <section className="lab-queue hp-plan" aria-label="Home collections">
      <FilterTiles
        label="Filter home collections by status"
        ready={!waiting && Boolean(data)}
        loading={waiting}
        tiles={[
          { ...ALL_TILE, count: rows.length },
          ...STATES.map((item) => ({ ...item, count: counts[item.key] })),
        ]}
        value={state}
        onChange={setState}
      />

      <div className="lab-toolbar">
        <StationDateFilter
          inline
          date={date === today ? "" : date}
          today={today}
          latest={null}
          label="Collection date"
          onDate={(next) => setDate(next || today)}
        />
        {date !== today ? (
          <button type="button" className="st-btn st-btn-g" onClick={() => setDate(today)}>
            Back to today
          </button>
        ) : null}
        <SearchBox
          value={search}
          onChange={setSearch}
          label="Search home collections by name, UHID or phone across all upcoming dates"
          placeholder="Search by name, UHID or phone — all dates"
          alwaysOpen
        />
        <ToggleSwitch
          checked={sameDay}
          onChange={setSameDay}
          disabled={filtered}
          label="Include same-day pending"
          hint="Also list patients whose appointment is on this date and whose sample is still pending"
        />
        <InfoTip label="this list">
          Collecting on {longDay(date)} for appointments on {longDay(shiftDay(date, 1))}
          {sameDay ? ", plus same-day appointments still pending" : ""}, and anyone who asked for
          this date.
        </InfoTip>
      </div>

      {searching ? (
        <p className="lab-toolbar__note">
          Search results across all upcoming home collections — check each patient&apos;s collection
          date.
        </p>
      ) : null}

      {waiting ? (
        <div className="lab-stage">
          <LoadingRows label="Loading home collections" rows={6} />
        </div>
      ) : isError && !data ? (
        <LabEmpty
          icon={TriangleAlert}
          title="Unable to load home collections"
          action={{ label: "Try again", onClick: () => refetch() }}
        >
          Please try again. If the problem continues, contact an administrator.
        </LabEmpty>
      ) : !rows.length ? (
        <LabEmpty
          icon={filtered ? SearchX : House}
          title={filtered ? "No matching home collections" : "No home collections"}
        >
          {filtered
            ? "No upcoming home collections match this name, UHID or phone."
            : `Nothing to collect on ${longDay(date)}.`}
        </LabEmpty>
      ) : !sections.length ? (
        <LabEmpty
          icon={SearchX}
          title="No home collections with this status"
          action={{ label: "Show all", onClick: () => setState("all") }}
        />
      ) : (
        sections.map((section) => (
          <LabSection
            key={section.key}
            icon={section.icon}
            tone={section.tone}
            title={section.title}
            count={section.rows.length}
          >
            <ul className="pt-list">
              {section.rows.map((row) => (
                <HomePlanRow
                  key={row.id}
                  row={row}
                  date={date}
                  today={today}
                  searching={searching}
                  canBill={canBill}
                  canAudit={canAudit}
                  busy={busy}
                  actions={actions}
                  appDates={appDates}
                />
              ))}
            </ul>
          </LabSection>
        ))
      )}
      {!waiting && data?.truncated ? (
        <p className="lab-toolbar__note">
          Showing the first {rows.length}. Search to narrow the list.
        </p>
      ) : null}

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
