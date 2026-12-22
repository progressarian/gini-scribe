import { useCallback } from "react";
import { ArrowLeft } from "lucide-react";
import Ico from "../Ico";
import { useSearchParams } from "react-router-dom";
import BillingDesk, { DESK_TABS } from "../../billing/counter/BillingDesk";
import { istToday, longDay, validCounterDate } from "../../billing/counter/CounterDate";
import "./HomePlanPanel.css";

const BILL_PARAMS = ["visit", "bill", "billday"];

export function useHomeBill() {
  const [params, setParams] = useSearchParams();
  const visitId = params.get("visit") || "";
  const billId = params.get("bill") || "";
  const day = validCounterDate(params.get("billday"));

  const update = useCallback(
    (next, options = {}) =>
      setParams(
        (current) => {
          const kept = new URLSearchParams(current);
          BILL_PARAMS.forEach((key) => kept.delete(key));
          Object.entries(next).forEach(([key, value]) => value && kept.set(key, value));
          return kept;
        },
        { replace: Boolean(options.replace) },
      ),
    [setParams],
  );

  const open = useCallback(
    (visit, onDay) => {
      const past = onDay && onDay < istToday() ? onDay : "";
      update({ visit, billday: past });
    },
    [update],
  );

  return { visitId, billId, day, open, update, close: () => update({}) };
}

export default function HomePlanBill({ bill }) {
  const onOpen = useCallback(
    (next, options) =>
      next.visit || next.bill ? bill.update({ ...next, billday: bill.day }, options) : bill.close(),
    [bill],
  );

  return (
    <div className="hp-bill">
      <div className="hp-bill__head">
        <button type="button" className="st-btn st-btn-g" onClick={bill.close}>
          <Ico as={ArrowLeft} /> Back to lab
        </button>
        <span className="hp-bill__who">Bill · {longDay(bill.day || istToday())}</span>
      </div>
      <BillingDesk
        tab={DESK_TABS.bill.key}
        visitId={bill.visitId}
        billId={bill.billId}
        onOpen={onOpen}
        date={bill.day}
        onDate={(day) => bill.update({ visit: bill.visitId, billday: day })}
      />
    </div>
  );
}
