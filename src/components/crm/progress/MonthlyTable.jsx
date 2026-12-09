import { useEffect, useState } from "react";
import api from "../../../services/api.js";
import { errorText } from "../import/importText.js";
import { daysText } from "./progressText.js";

const SPANS = [3, 6, 12];

const perDay = (cell) => (cell.per_working_day == null ? "—" : cell.per_working_day.toFixed(1));

function Cell({ cell }) {
  return (
    <td>
      <span className="prg__month-n">{perDay(cell)}</span>
      <span className="prg__month-sub">
        {cell.visits} visit{cell.visits === 1 ? "" : "s"} · {daysText(cell.working_days)} day
        {cell.working_days === 1 ? "" : "s"}
        {cell.days_off > 0 ? ` · ${daysText(cell.days_off)} off` : ""}
      </span>
    </td>
  );
}

export default function MonthlyTable({ params, colorOf, onPick }) {
  const [months, setMonths] = useState(6);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify(params);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    api
      .get("/api/crm/progress/monthly", { params: { ...params, months } })
      .then(({ data: body }) => !cancelled && setData(body))
      .catch((e) => !cancelled && setErr(errorText(e, "Unable to load the monthly report.")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [key, months, retry]);

  const team = data && data.staff.length > 1;

  return (
    <section className="prg__section" aria-labelledby="prg-monthly">
      <div className="prg__section-head">
        <h2 id="prg-monthly" className="prg__h2">
          Visits per working day by month
        </h2>
        <div className="rep__chips" role="group" aria-label="Months to show">
          {SPANS.map((n) => (
            <button
              key={n}
              type="button"
              className={`rep__chip ${months === n ? "rep__chip--on" : ""}`}
              aria-pressed={months === n}
              onClick={() => setMonths(n)}
            >
              {n} months
            </button>
          ))}
        </div>
      </div>

      {err && (
        <div className="rep__err" role="alert">
          {err}{" "}
          <button type="button" className="asg__link" onClick={() => setRetry((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}

      {!err && !data && <div className="prg__card asg__skeleton prg__month-skeleton" />}

      {!err && data && data.staff.length === 0 && (
        <p className="rep__empty">No staff to show for these filters.</p>
      )}

      {!err && data && data.staff.length > 0 && (
        <div className="prg__scroll" aria-busy={loading}>
          <table className="prg__table prg__table--staff prg__table--monthly">
            <thead>
              <tr>
                <th scope="col">Staff</th>
                {data.months.map((m) => (
                  <th key={m.value} scope="col">
                    {m.label}
                  </th>
                ))}
                <th scope="col">All {data.months.length} months</th>
              </tr>
            </thead>
            <tbody>
              {data.staff.map((s) => (
                <tr key={s.id}>
                  <th scope="row">
                    {team ? (
                      <button type="button" className="prg__rep" onClick={() => onPick(s.id)}>
                        <span
                          className="prg__swatch"
                          style={{ background: colorOf(s.id) }}
                          aria-hidden="true"
                        />
                        {s.full_name}
                      </button>
                    ) : (
                      s.full_name
                    )}
                  </th>
                  {s.months.map((c) => (
                    <Cell key={c.month} cell={c} />
                  ))}
                  <Cell cell={s.overall} />
                </tr>
              ))}
            </tbody>
            {team && (
              <tfoot>
                <tr>
                  <th scope="row">All staff</th>
                  {data.total.months.map((c) => (
                    <Cell key={c.month} cell={c} />
                  ))}
                  <Cell cell={data.total.overall} />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      <p className="rep__hint">
        Each cell is visits ÷ working days for that month. Working days leave out Sundays, clinic
        holidays, approved leave (including emergency leave) and activity days. The current month
        counts up to today. The last month shown is the month of the report's end date.
      </p>
    </section>
  );
}
