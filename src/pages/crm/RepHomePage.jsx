import { useState, useEffect } from "react";
import { useSearchParams, Link } from "react-router-dom";
import api from "../../services/api.js";
import { downloadFile } from "../../lib/downloadBlob.js";
import { errorText } from "../../components/crm/import/importText.js";
import {
  startAutoDrain,
  pendingCount,
  pendingItems,
  remove as removeQueued,
  retryNow,
} from "../../crm/offlineQueue.js";
import PendingVisits from "../../components/crm/home/PendingVisits.jsx";
import AssignmentsPanel from "../../components/crm/AssignmentsPanel.jsx";
import RemovalRequestsPanel from "../../components/crm/doctors/RemovalRequestsPanel.jsx";
import DaysOffPanel from "../../components/crm/daysOff/DaysOffPanel.jsx";
import DueList from "../../components/crm/home/DueList.jsx";
import DoctorsList from "../../components/crm/home/DoctorsList.jsx";
import ReferralsList from "../../components/crm/home/ReferralsList.jsx";
import TasksPanel from "../../components/crm/tasks/TasksPanel.jsx";
import TodayPanel from "../../components/crm/tasks/TodayPanel.jsx";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";

// The rep's home screen (brief §13). Opened one-handed, in a corridor.
//
// Ordered by what the rep does next, not by what the data model contains:
// who is overdue, who have I already seen today, who else is on my patch. The
// only number that matters at the top is how many doctors still need visiting.

const TABS = [
  { key: "due", label: "To visit" },
  // Open leads sit beside the visit list, not behind a doctor. A referral
  // nobody can see is a referral nobody chases (§6).
  { key: "referrals", label: "Referrals" },
  { key: "today", label: "Today" },
  { key: "doctors", label: "My doctors" },
  { key: "tasks", label: "Tasks" },
  { key: "leave", label: "Holidays & leave" },
];

const ASSIGNMENTS_TAB = { key: "assignments", label: "Assignments" };
const TAB_STORE = "crm.home.tab";

function rememberedTab() {
  try {
    return sessionStorage.getItem(TAB_STORE);
  } catch {
    return null;
  }
}

function rememberTab(key) {
  try {
    sessionStorage.setItem(TAB_STORE, key);
  } catch {
    return;
  }
}
const REMOVALS_TAB = { key: "removals", label: "Removal requests" };
const SEES_EVERY_DOCTOR = ["ceo_admin", "head_of_growth"];

export default function RepHomePage() {
  const me = useAuthStore((st) => st.currentDoctor);
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const requestedTab = params.get("tab") || rememberedTab() || "due";
  const [removalsWaiting, setRemovalsWaiting] = useState(0);
  const [leaveWaiting, setLeaveWaiting] = useState(0);
  const [pending, setPending] = useState(pendingCount());
  const [queueItems, setQueueItems] = useState(pendingItems());
  const [retrying, setRetrying] = useState(false);
  const [retryResult, setRetryResult] = useState(null);
  const [referrals, setReferrals] = useState(null);
  const [listFilters, setListFilters] = useState({});
  const [refreshKey, setRefreshKey] = useState(0);
  const [err, setErr] = useState(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetErr, setSheetErr] = useState(null);

  const justLogged = params.get("logged");
  const justReferred = params.get("referral");

  const load = () =>
    Promise.all([
      api.get("/api/crm/home", { params: { lists: 0 } }).then(({ data }) => setData(data)),
      api
        .get("/api/crm/referrals", { params: { page: 1 } })
        .then(({ data }) => setReferrals(data))
        .catch(() => setReferrals({ referrals: [], summary: {} })),
    ]).catch((e) => setErr(e?.response?.data?.error || "Could not load your doctors"));

  const reload = () => load().then(() => setRefreshKey((n) => n + 1));

  const sendVisit = (v) => api.post("/api/crm/visits", v).then((r) => r.data);

  const retryQueue = async () => {
    setRetrying(true);
    setRetryResult(null);
    try {
      const result = await retryNow(sendVisit);
      setRetryResult(result);
      setPending(pendingCount());
      setQueueItems(pendingItems());
      if (result.sent > 0) reload();
    } finally {
      setRetrying(false);
    }
  };

  useEffect(() => {
    load();
    // The queue drains here rather than on the visit screen, because this is
    // the screen a rep leaves open between calls — and the one they reopen
    // when they walk back into signal.
    const stop = startAutoDrain(sendVisit, (remaining) => {
      setPending(remaining);
      setQueueItems(pendingItems());
      if (remaining === 0) reload();
    });
    return stop;
  }, []);

  useEffect(() => {
    if (!justLogged && !justReferred) return;
    const t = setTimeout(
      () =>
        setParams(
          (current) => {
            const next = new URLSearchParams(current);
            ["logged", "secs", "referral"].forEach((k) => next.delete(k));
            return next;
          },
          { replace: true },
        ),
      4000,
    );
    return () => clearTimeout(t);
  }, [justLogged, justReferred, setParams]);

  const leadView = SEES_EVERY_DOCTOR.includes(data?.user?.role);

  useEffect(() => {
    if (!leadView) return;
    api
      .get("/api/crm/removal-requests", { params: { status: "pending" } })
      .then(({ data: body }) => setRemovalsWaiting(body.counts.pending))
      .catch(() => setRemovalsWaiting(0));
    api
      .get("/api/crm/days-off", { params: { status: "pending" } })
      .then(({ data: body }) => setLeaveWaiting(body.pending))
      .catch(() => setLeaveWaiting(0));
  }, [leadView, refreshKey]);

  const tabs = [...TABS, ...(leadView ? [ASSIGNMENTS_TAB, REMOVALS_TAB] : [])];
  const tab = tabs.some((t) => t.key === requestedTab) ? requestedTab : "due";

  const setTab = (key) => {
    rememberTab(key);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (key === "due") next.delete("tab");
        else next.set("tab", key);
        return next;
      },
      { replace: true },
    );
  };

  useEffect(() => {
    if (data) rememberTab(tab);
  }, [tab, data]);

  const filtersFor = (key) => listFilters[key] || {};
  const setFiltersFor = (key) => (next) => setListFilters((prev) => ({ ...prev, [key]: next }));

  if (err)
    return (
      <div className="rep rep--wide">
        <div className="rep__err">{err}</div>
      </div>
    );
  if (!data)
    return (
      <div className="rep rep--wide">
        <div className="rep__loading">Loading…</div>
      </div>
    );

  const p = data.performance;
  const canImport = hasCapability(me, CAPABILITIES.CRM_IMPORT);

  const downloadSheet = async () => {
    setSheetBusy(true);
    setSheetErr(null);
    try {
      await downloadFile("/api/crm/visits/sheet.xlsx", "my-visits.xlsx");
    } catch (e) {
      setSheetErr(errorText(e, "Unable to download your sheet."));
    } finally {
      setSheetBusy(false);
    }
  };

  return (
    <div className="rep rep--wide">
      <header className="rep__head">
        <div>
          <span className="rep__eyebrow">Growth</span>
          <h1 className="rep__title">{data.user.name?.split(" ")[0] || "Today"}</h1>
        </div>
        {pending > 0 && (
          <span
            className={`rep__pending ${queueItems.some((i) => i.last_status) ? "rep__pending--err" : ""}`}
            title="Visits saved on this phone, waiting to sync"
          >
            {pending} to sync
          </span>
        )}
      </header>

      <PendingVisits
        items={queueItems}
        busy={retrying}
        onRetry={retryQueue}
        onRemove={(item) => {
          removeQueued(item.visit.id);
          setPending(pendingCount());
          setQueueItems(pendingItems());
          setRetryResult(null);
        }}
        result={retryResult}
      />

      <section className="rep__perf" aria-label="This month">
        <dl className="rep__perf-stats">
          <div>
            <dt>Visits this month</dt>
            <dd>{p.visits_month}</dd>
          </div>
          <div title="Leaves out Sundays, holidays, approved leave and activity days">
            <dt>Per working day</dt>
            <dd>{p.per_working_day_month == null ? "—" : p.per_working_day_month.toFixed(1)}</dd>
          </div>
          <div>
            <dt>Unique doctors</dt>
            <dd>{p.unique_doctors_month}</dd>
          </div>
          <div>
            <dt>Assigned</dt>
            <dd>{p.doctors_assigned}</dd>
          </div>
        </dl>
        <div className="rep__perf-actions">
          <Link to="/crm/doctors/new" className="rep__perf-action rep__perf-action--primary">
            Add doctor
          </Link>
          <button
            type="button"
            className="rep__perf-action"
            onClick={downloadSheet}
            disabled={sheetBusy}
          >
            {sheetBusy ? "Preparing…" : "Download my sheet"}
          </button>
          <Link to="/crm/visits/import" className="rep__perf-action">
            Upload visits
          </Link>
          <Link to="/crm/progress" className="rep__perf-action">
            View progress
          </Link>
          {canImport && (
            <Link to="/crm/import" className="rep__perf-action">
              Import list
            </Link>
          )}
        </div>
        {sheetErr && (
          <p className="rep__perf-err" role="alert">
            {sheetErr}
          </p>
        )}
        {leadView && removalsWaiting > 0 && (
          <p className="rep__perf-note" role="status">
            {removalsWaiting} removal request{removalsWaiting === 1 ? "" : "s"} waiting for you.{" "}
            <button type="button" className="asg__link" onClick={() => setTab("removals")}>
              Review
            </button>
          </p>
        )}
        {leadView && leaveWaiting > 0 && (
          <p className="rep__perf-note" role="status">
            {leaveWaiting} leave request{leaveWaiting === 1 ? "" : "s"} waiting for you.{" "}
            <button type="button" className="asg__link" onClick={() => setTab("leave")}>
              Review
            </button>
          </p>
        )}
      </section>

      {justLogged && (
        <div className="rep__toast">Visit logged{justLogged ? ` — ${justLogged}` : ""}</div>
      )}
      {justReferred && (
        <div className="rep__toast">
          Referral {justReferred} logged — claimed until the patient confirms at registration
        </div>
      )}

      <div className="rep__stats">
        <Stat n={data.due_summary?.total ?? data.due_visits.length} label="To visit" tone="warn" />
        <Stat n={p.visits_today} label="Today" />
        <Stat
          n={referrals?.summary?.open ?? 0}
          label="Open leads"
          tone={referrals?.summary?.untouched ? "warn" : null}
        />
        <Stat
          n={p.doctors_incomplete}
          label="Need details"
          tone={p.doctors_incomplete ? "warn" : null}
        />
      </div>

      <nav className="rep__tabs" aria-label="CRM lists">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`rep__tab ${tab === t.key ? "rep__tab--on" : ""}`}
            aria-pressed={tab === t.key}
            onClick={() => setTab(t.key)}
          >
            {t.label}
            {t.key === "due" && (data.due_summary?.total ?? 0) > 0 && (
              <span className="rep__badge">{data.due_summary.total}</span>
            )}
            {t.key === "referrals" && (referrals?.summary?.open ?? 0) > 0 && (
              <span className="rep__badge">{referrals.summary.open}</span>
            )}
            {t.key === "removals" && removalsWaiting > 0 && (
              <span className="rep__badge">{removalsWaiting}</span>
            )}
            {t.key === "leave" && leadView && leaveWaiting > 0 && (
              <span className="rep__badge">{leaveWaiting}</span>
            )}
          </button>
        ))}
      </nav>

      {tab === "due" && (
        <DueList
          filters={filtersFor("due")}
          onChange={setFiltersFor("due")}
          refreshKey={refreshKey}
        />
      )}

      {tab === "referrals" && (
        <ReferralsList
          filters={filtersFor("referrals")}
          onChange={setFiltersFor("referrals")}
          refreshKey={refreshKey}
          onChanged={reload}
        />
      )}

      {tab === "today" && <TodayPanel refreshKey={refreshKey} onChanged={load} />}

      {tab === "doctors" && (
        <DoctorsList
          filters={filtersFor("doctors")}
          onChange={setFiltersFor("doctors")}
          refreshKey={refreshKey}
          onChanged={reload}
        />
      )}

      {tab === "assignments" && leadView && <AssignmentsPanel />}

      {tab === "removals" && leadView && (
        <RemovalRequestsPanel onCountChange={setRemovalsWaiting} />
      )}

      {tab === "tasks" && <TasksPanel refreshKey={refreshKey} onChanged={load} />}

      {tab === "leave" && <DaysOffPanel onPendingChange={setLeaveWaiting} onChanged={load} />}
    </div>
  );
}

function Stat({ n, label, tone }) {
  return (
    <div className={`rep__stat ${tone ? `rep__stat--${tone}` : ""}`}>
      <span className="rep__stat-n">{n}</span>
      <span className="rep__stat-l">{label}</span>
    </div>
  );
}
