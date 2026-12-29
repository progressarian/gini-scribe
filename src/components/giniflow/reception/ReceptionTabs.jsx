import { useEffect, useRef } from "react";
import {
  BadgeCheck,
  Bell,
  Clock,
  ConciergeBell,
  FlaskConical,
  Inbox,
  PiggyBank,
  Pill,
  ReceiptText,
  Ticket,
  Undo2,
  Wallet,
} from "lucide-react";
import Ico from "../Ico";
import { DESK_TABS } from "../../billing/counter/BillingDesk";

export const RECEPTION_TAB = {
  arrivals: "arrivals",
  tokens: "tokens",
};

const TAB_ICONS = {
  [RECEPTION_TAB.arrivals]: ConciergeBell,
  [RECEPTION_TAB.tokens]: Ticket,
  [DESK_TABS.bill.key]: ReceiptText,
  [DESK_TABS.dues.key]: Wallet,
  [DESK_TABS.shift.key]: Clock,
  [DESK_TABS.refunds.key]: Undo2,
  [DESK_TABS.deposits.key]: PiggyBank,
  [DESK_TABS.memberships.key]: BadgeCheck,
  [DESK_TABS.requests.key]: Inbox,
  [DESK_TABS.pharmacy.key]: Pill,
};

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

function Tab({ tabKey, current, onSelect, entry, describedBy, children }) {
  const selected = useRef(null);
  const on = current === tabKey;
  useEffect(() => {
    if (on) selected.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [on]);
  return (
    <button
      ref={selected}
      type="button"
      role="tab"
      id={entry?.tabId}
      aria-controls={on ? entry?.panelId : undefined}
      aria-selected={on}
      aria-describedby={describedBy}
      className={`st-tab${on ? " on" : ""}`}
      onClick={() => onSelect(tabKey)}
    >
      <Ico as={TAB_ICONS[tabKey]} size={15} />
      {children}
    </button>
  );
}

export default function ReceptionTabs({
  tab,
  setTab,
  deskTabs,
  canToken,
  arrivalsCount,
  toMarkArrivedCount,
  refundsCount,
  requestsCount,
  feeChangesCount,
  testsToBillCount,
}) {
  return (
    <div className="st-tabs rc-tabs rec-tabs" role="tablist" aria-label="Reception">
      <Tab tabKey={RECEPTION_TAB.arrivals} current={tab} onSelect={setTab}>
        Arrivals <span className="st-tab-n">{arrivalsCount}</span>
        {toMarkArrivedCount > 0 && (
          <span
            className="st-tab-n st-tab-n--alert"
            aria-label={`${toMarkArrivedCount} to mark arrived for appointment`}
            title="Tests done and booked with a consultant — mark “Arrived for appointment”"
          >
            <Ico as={Bell} size={11} /> {toMarkArrivedCount}
          </span>
        )}
      </Tab>
      {canToken && (
        <Tab tabKey={RECEPTION_TAB.tokens} current={tab} onSelect={setTab}>
          Chief tokens
        </Tab>
      )}
      {deskTabs.map((entry) => {
        const isBill = entry.key === DESK_TABS.bill.key;
        return (
          <Tab
            key={entry.key}
            tabKey={entry.key}
            current={tab}
            onSelect={setTab}
            entry={entry}
            describedBy={isBill && testsToBillCount > 0 ? "rc-tests-to-bill" : undefined}
          >
            {entry.label}
            {isBill && feeChangesCount > 0 && (
              <span
                className="st-tab-n st-tab-n--alert"
                aria-label={`${plural(feeChangesCount, "consultant fee change")} to settle`}
                title="Consultant changed — fee to settle"
              >
                {feeChangesCount}
              </span>
            )}
            {isBill && testsToBillCount > 0 && (
              <>
                <span
                  className="st-tab-n"
                  aria-hidden="true"
                  title="Tests ordered and not billed yet"
                >
                  <Ico as={FlaskConical} size={11} /> {testsToBillCount}
                </span>
                <span id="rc-tests-to-bill" hidden>
                  {`${plural(testsToBillCount, "patient")} with tests to bill`}
                </span>
              </>
            )}
            {entry.key === DESK_TABS.refunds.key && (
              <span className="st-tab-n" aria-label={`${refundsCount} to pay back`}>
                {refundsCount}
              </span>
            )}
            {entry.key === DESK_TABS.requests.key && (
              <span
                className={`st-tab-n${requestsCount > 0 ? " st-tab-n--alert" : ""}`}
                aria-label={`${plural(requestsCount, "request")} waiting for you`}
              >
                {requestsCount}
              </span>
            )}
          </Tab>
        );
      })}
    </div>
  );
}
