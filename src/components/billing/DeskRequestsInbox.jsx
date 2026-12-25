import { useEffect, useId, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { CalendarClock, CalendarPlus, LockOpen, ReceiptText, TestTubeDiagonal } from "lucide-react";
import Ico from "../giniflow/Ico";
import DeskRequestsPage from "../../pages/billing/DeskRequestsPage";
import TestCancellationsPage from "../../pages/billing/TestCancellationsPage";
import ReportReleasesPage from "../../pages/billing/ReportReleasesPage";
import DateChangeRequests from "../requests/DateChangeRequests";
import LabAppRequests from "../requests/LabAppRequests";
import ServiceRequests from "../requests/ServiceRequests";
import useDeskRequestsLive from "../../queries/hooks/useDeskRequestsLive";
import { useApprovalsWaiting } from "../../queries/hooks/useApprovals";
import { useRequestFilters } from "./RequestFilters";
import "../giniflow/lab/labRoom.css";
import "./deskRequestsInbox.css";

export const INBOX_TABS = {
  desk: { key: "desk", label: "Billing requests", icon: ReceiptText },
  tests: { key: "tests", label: "Test cancellations", icon: TestTubeDiagonal },
  releases: { key: "releases", label: "Report release", icon: LockOpen },
  dates: { key: "dates", label: "Date changes (app)", icon: CalendarClock },
  services: { key: "services", label: "App bookings", icon: CalendarPlus },
};

export default function DeskRequestsInbox({ param = "tab", live = true, defaultStatus }) {
  useDeskRequestsLive(live);
  const [params, setParams] = useSearchParams();
  const waiting = useApprovalsWaiting();
  const baseId = useId();
  const tabsRef = useRef(null);
  const filters = useRequestFilters({ status: defaultStatus });
  const tabs = [
    waiting.desk && { ...INBOX_TABS.desk, count: waiting.deskCount },
    waiting.tests && { ...INBOX_TABS.tests, count: waiting.testsCount },
    waiting.releases && { ...INBOX_TABS.releases, count: waiting.releasesCount },
    waiting.dates && { ...INBOX_TABS.dates, count: waiting.datesCount },
    waiting.services && { ...INBOX_TABS.services, count: waiting.servicesCount },
  ].filter(Boolean);
  const requested = params.get(param);
  const current = tabs.find((t) => t.key === requested) ?? tabs[0];
  useEffect(() => {
    tabsRef.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current?.key]);
  if (!current) return null;
  const tabId = (key) => `${baseId}-${key}`;
  const panelId = `${baseId}-panel`;

  const choose = (key) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set(param, key);
        return next;
      },
      { replace: true },
    );

  const onKeyDown = (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const index = tabs.findIndex((t) => t.key === current.key);
    const next = tabs[(index + step + tabs.length) % tabs.length];
    choose(next.key);
    tabsRef.current?.querySelector(`#${CSS.escape(tabId(next.key))}`)?.focus();
  };

  const page =
    current.key === INBOX_TABS.dates.key ? (
      <DateChangeRequests
        title="Date changes patients asked for in the app"
        tip="Approving moves the visit, home collection or lab test date. The patient sees your answer in the app."
      />
    ) : current.key === INBOX_TABS.services.key ? (
      <div className="dri__stack">
        <ServiceRequests
          title="Doctor, therapy and home care"
          tip="Offer the patient a day and slot. It is booked when they accept in the app, or straight away if they agreed on a call."
        />
        <LabAppRequests
          homeOnly
          title="Home lab collection"
          tip="Approving a home collection adds the patient to the lab's Home list for that day."
        />
      </div>
    ) : current.key === INBOX_TABS.releases.key ? (
      <ReportReleasesPage live={false} filters={filters} canDecide />
    ) : current.key === INBOX_TABS.tests.key ? (
      <TestCancellationsPage live={false} filters={filters} />
    ) : (
      <DeskRequestsPage live={false} filters={filters} />
    );

  return (
    <div className="dri">
      {tabs.length > 1 ? (
        <div
          className="st-tabs dri__tabs"
          role="tablist"
          aria-label="Desk requests"
          ref={tabsRef}
          onKeyDown={onKeyDown}
        >
          {tabs.map((t) => {
            const on = t.key === current.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={tabId(t.key)}
                aria-selected={on}
                aria-controls={panelId}
                tabIndex={on ? 0 : -1}
                className={`st-tab dri__tab${on ? " on" : ""}`}
                onClick={() => choose(t.key)}
              >
                <Ico as={t.icon} size={15} />
                {t.label}
                <span
                  className={`st-tab-n${t.count ? "" : " dri__zero"}`}
                  aria-label={`${t.count} waiting`}
                >
                  {t.count}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      <div
        id={panelId}
        role={tabs.length > 1 ? "tabpanel" : undefined}
        aria-labelledby={tabs.length > 1 ? tabId(current.key) : undefined}
        className="dri__panel"
      >
        {page}
      </div>
    </div>
  );
}
