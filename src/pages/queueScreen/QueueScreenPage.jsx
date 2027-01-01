import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, LogOut, Maximize } from "lucide-react";
import Ico from "../../components/giniflow/Ico";
import LiveBadge from "../../components/giniflow/LiveBadge";
import usePagedRows from "../../hooks/usePagedRows";
import useQueueScreenSettings from "../../hooks/useQueueScreenSettings";
import { useQueueLive, useQueueScreen } from "../../queries/hooks/useQueueScreen";
import useAuthStore from "../../stores/authStore";
import { doctorLabel } from "../../../shared/labOnly.js";
import { isEmergencyToken } from "../../../shared/giniflowStatus.js";
import { ROLES, normalizeRole } from "../../../shared/permissions.js";
import QueueScreenSettings from "./QueueScreenSettings";
import "../../styles/giniflow-theme.css";
import "./QueueScreenPage.css";

const CLOCK = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
});
const DAY = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  weekday: "long",
  day: "numeric",
  month: "long",
});

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <p className="qs-clock">
      <time dateTime={now.toISOString()}>{CLOCK.format(now)}</time>
      <span>{DAY.format(now)}</span>
    </p>
  );
}

function useScreenAwake() {
  useEffect(() => {
    let lock = null;
    let closed = false;
    const keepAwake = async () => {
      if (document.visibilityState !== "visible") return;
      lock = await navigator.wakeLock?.request("screen").catch(() => null);
      if (closed) lock?.release();
    };
    keepAwake();
    document.addEventListener("visibilitychange", keepAwake);
    return () => {
      closed = true;
      document.removeEventListener("visibilitychange", keepAwake);
      lock?.release();
    };
  }, []);
}

function Token({ token }) {
  if (token == null) return <span className="qs-token qs-token--none">No token</span>;
  return (
    <span className={`qs-token${isEmergencyToken(token) ? " qs-token--emergency" : ""}`}>
      {token}
      {isEmergencyToken(token) && <small>Emergency</small>}
    </span>
  );
}

const HOSPITAL_NAME = "Gini Advanced Care Hospital";

const currentTokens = (rows) =>
  rows
    .filter((row) => row.token != null)
    .map((row) => (isEmergencyToken(row.token) ? "Emergency" : row.token))
    .join(", ");

const details = (row, show) =>
  [show.fileNo && row.fileNo, show.gender && row.sex].filter(Boolean).join(" · ");

function NowPanel({ tone, title, rows, show }) {
  return (
    <section className={`qs-now qs-now--${tone}`} aria-label={title}>
      <h2>{title}</h2>
      <ul className={rows.length > 1 ? "is-many" : undefined}>
        {rows.map((row) => (
          <li key={row.visitId}>
            <Token token={row.token} />
            <div className="qs-now__who">
              <strong>{row.name}</strong>
              <span>{details(row, show)}</span>
              {show.assignedDoctor && row.moName && <span>{doctorLabel(row.moName)}</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const ONE_COLUMN_UP_TO = 14;
const TWO_LINE_NAMES_UP_TO = 6;

const STACKED_FROM = 3;

const columnCount = (chosen, count) =>
  Math.min(chosen || (count > ONE_COLUMN_UP_TO ? 2 : 1), Math.max(1, count));

const splitRows = (rows, columns) => {
  const size = Math.floor(rows.length / columns);
  const extra = rows.length % columns;
  return Array.from({ length: Math.min(columns, rows.length) }, (_, i) => {
    const start = i * size + Math.min(i, extra);
    return rows.slice(start, start + size + (i < extra ? 1 : 0));
  });
};

function WaitingColumn({ rows, label, stacked, show }) {
  const fileNo = show.fileNo && !stacked;
  const gender = show.gender && !stacked;
  return (
    <table aria-label={label}>
      <thead>
        <tr>
          <th scope="col" className="qs-col-token">
            Token
          </th>
          <th scope="col">Patient name</th>
          {fileNo && (
            <th scope="col" className="qs-col-file">
              File no
            </th>
          )}
          {gender && (
            <th scope="col" className="qs-col-gender">
              Gender
            </th>
          )}
          {show.assignedDoctor && (
            <th scope="col" className="qs-col-doctor">
              Assigned doctor
            </th>
          )}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.visitId}>
            <td>
              <Token token={row.token} />
            </td>
            <th scope="row">
              <span className="qs-clamp" title={row.name}>
                {row.name}
              </span>
              {stacked && <small className="qs-clamp">{details(row, show)}</small>}
            </th>
            {fileNo && (
              <td>
                <span className="qs-clamp">{row.fileNo || "—"}</span>
              </td>
            )}
            {gender && <td>{row.sex || "—"}</td>}
            {show.assignedDoctor && (
              <td className="qs-cell-doctor">
                <span className="qs-clamp">{doctorLabel(row.moName)}</span>
              </td>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function WaitingList({ rows, settings }) {
  const { shown, page, pages, start, go } = usePagedRows(rows, {
    perPage: settings.perScreen,
    seconds: settings.seconds,
    auto: settings.autoPage,
  });
  const fullPage = Math.min(rows.length, settings.perScreen);
  const columns = columnCount(settings.columns, fullPage);
  const perColumn = Math.max(1, Math.ceil(fullPage / columns));
  const stacked = columns >= STACKED_FROM;
  const dense = columns > 1 || perColumn > TWO_LINE_NAMES_UP_TO;
  return (
    <section className="qs-waiting" aria-label="Waiting patients">
      <header>
        <h2>Waiting</h2>
        <p>
          {rows.length} {rows.length === 1 ? "patient" : "patients"}
          {pages > 1 &&
            ` · showing ${start + 1}–${start + shown.length}, page ${page + 1} of ${pages}`}
        </p>
        {pages > 1 && !settings.autoPage && (
          <div className="qs-pager">
            <button type="button" aria-label="Previous page" onClick={() => go(-1)}>
              <Ico as={ChevronLeft} size={20} />
            </button>
            <button type="button" aria-label="Next page" onClick={() => go(1)}>
              <Ico as={ChevronRight} size={20} />
            </button>
          </div>
        )}
      </header>
      <div className="qs-waiting__area">
        {rows.length === 0 ? (
          <p className="qs-empty">No patients are waiting right now.</p>
        ) : (
          <div
            className={`qs-columns${dense ? " is-dense" : ""}${stacked ? " is-stacked" : ""}`}
            style={{ "--cols": columns, "--rows": perColumn }}
          >
            {splitRows(shown, columns).map((part, i) => (
              <WaitingColumn
                key={i}
                rows={part}
                stacked={stacked}
                show={settings.show}
                label={`Waiting patients, column ${i + 1}`}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export default function QueueScreenPage() {
  const live = useQueueLive();
  const { data, isLoading, isError, refetch } = useQueueScreen(live);
  const logout = useAuthStore((s) => s.handleLogout);
  const isDisplay = useAuthStore(
    (s) => normalizeRole(s.currentDoctor?.role) === ROLES.QUEUE_DISPLAY,
  );
  const [settings, changeSettings] = useQueueScreenSettings();
  const { show } = settings;
  const showDoctor = data?.withDoctor.length > 0;
  const showRx = data?.rxExplain.length > 0;
  useScreenAwake();
  const compact = Math.min(data?.waiting.length ?? 0, settings.perScreen) > ONE_COLUMN_UP_TO;

  return (
    <div className={`gf-tokens qs${compact ? " qs--compact" : ""}`}>
      <header className="qs-head">
        <div className="qs-brand">
          <img src="/brand/logo.png" alt="Gini Health" className="qs-logo" />
          <div>
            <h1>{HOSPITAL_NAME}</h1>
            <p>Please wait for your token number</p>
          </div>
        </div>
        {data && show.currentToken && (
          <p className="qs-current" aria-label="Current token number">
            <span>Current token</span>
            <strong>{currentTokens(data.withDoctor) || "—"}</strong>
          </p>
        )}
        <div className="qs-head__tools">
          <LiveBadge stale={live === false} failed={isError} className="qs-live" />
          <Clock />
          <QueueScreenSettings settings={settings} onChange={changeSettings} />
          <button
            type="button"
            className="qs-tool"
            aria-label="Full screen"
            title="Full screen"
            onClick={() =>
              document.fullscreenElement
                ? document.exitFullscreen()
                : document.documentElement.requestFullscreen?.()
            }
          >
            <Ico as={Maximize} size={18} />
          </button>
          {isDisplay && (
            <button
              type="button"
              className="qs-tool"
              aria-label="Sign out"
              title="Sign out"
              onClick={() => logout()}
            >
              <Ico as={LogOut} size={18} />
            </button>
          )}
        </div>
      </header>
      {data ? (
        <main className="qs-main">
          {(showDoctor || showRx) && (
            <div className="qs-top">
              {showDoctor && (
                <NowPanel
                  tone="doctor"
                  title="Now with doctor"
                  rows={data.withDoctor}
                  show={show}
                />
              )}
              {showRx && (
                <NowPanel
                  tone="rx"
                  title="Prescription explain"
                  rows={data.rxExplain}
                  show={show}
                />
              )}
            </div>
          )}
          <WaitingList rows={data.waiting} settings={settings} />
        </main>
      ) : (
        <main className="qs-main qs-main--state">
          {isLoading ? (
            <p role="status">Loading the queue…</p>
          ) : (
            <div role="alert">
              <p>Unable to load the queue. Trying again automatically.</p>
              <button type="button" className="qs-retry" onClick={() => refetch()}>
                Try again
              </button>
            </div>
          )}
        </main>
      )}
    </div>
  );
}
