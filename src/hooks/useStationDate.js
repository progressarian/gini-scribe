import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";
import { istToday, validCounterDate } from "../components/billing/counter/CounterDate";

export default function useStationDate() {
  const [params, setParams] = useSearchParams();
  const date = validCounterDate(params.get("date"));
  const setDate = useCallback(
    (day) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (day && day < istToday()) next.set("date", day);
          else next.delete("date");
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );
  return { date, setDate, today: istToday() };
}
