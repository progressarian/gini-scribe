import { useCallback, useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { COLLECTION_KINDS } from "../../../../../shared/billingVocab.js";
import { rangeProblem, readRange } from "../../staff/rangeFilters";
import { istToday } from "../CounterDate";

const PREFIX = "shift_";

export function useShiftFilters() {
  const [params, setParams] = useSearchParams();
  const today = istToday();

  const filters = useMemo(() => {
    const read = (key) => params.get(`${PREFIX}${key}`) ?? "";
    const kind = read("kind");
    return {
      ...readRange(read, today),
      staff: read("staff"),
      q: read("q"),
      kind: COLLECTION_KINDS.includes(kind) ? kind : "",
      page: Math.max(1, Number(read("page")) || 1),
    };
  }, [params, today]);

  const update = useCallback(
    (patch) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const [key, value] of Object.entries({ page: "", ...patch })) {
            if (value) next.set(`${PREFIX}${key}`, String(value));
            else next.delete(`${PREFIX}${key}`);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  return { filters, update, today, problem: rangeProblem(filters, today) };
}
