import { useEffect, useState } from "react";
import api from "../../../services/api.js";
import { errorText } from "../import/importText.js";
import { DAY_OFF_ACTIVITY, DAY_OFF_EMERGENCY } from "../../../../shared/crmVocab.js";
import { monthText } from "../progress/progressText.js";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const weekdayIndex = (day) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

function weeksOf(days) {
  const weeks = [];
  let week = null;
  for (const d of days) {
    if (d.sunday) continue;
    const i = weekdayIndex(d.day);
    if (!week || i === 0) {
      week = Array(6).fill(null);
      weeks.push(week);
    }
    week[i] = d;
  }
  return weeks;
}

function personNote(p) {
  const parts = [];
  if (p.category === "activity")
    parts.push(p.note ? `${DAY_OFF_ACTIVITY.label}: ${p.note}` : DAY_OFF_ACTIVITY.label);
  if (p.portion === "half") parts.push("Half day");
  if (p.status === "pending") parts.push("Waiting");
  if (p.emergency) parts.push(DAY_OFF_EMERGENCY.label);
  return parts.join(" · ");
}

function DayCell({ day, today }) {
  if (!day) return <td className="woc__cell woc__cell--blank" />;
  const n = Number(day.day.slice(8));
  const isToday = day.day === today;
  return (
    <td
      className={`woc__cell ${day.holiday ? "woc__cell--holiday" : ""} ${
        isToday ? "woc__cell--today" : ""
      }`}
      aria-current={isToday ? "date" : undefined}
    >
      <span className="woc__n">
        {n}
        {isToday && <span className="woc__today"> Today</span>}
      </span>
      {day.holiday && <span className="woc__holiday">Holiday · {day.holiday}</span>}
      {day.people.length > 0 && (
        <ul className="woc__people">
          {day.people.map((p) => {
            const note = personNote(p);
            return (
              <li
                key={p.request_id + p.user_id}
                className={`woc__person ${p.status === "pending" ? "woc__person--waiting" : ""} ${
                  p.emergency ? "woc__person--emergency" : ""
                } ${p.category === "activity" ? "woc__person--activity" : ""}`}
              >
                <span className="woc__name">{p.full_name}</span>
                {note && <span className="woc__note">{note}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </td>
  );
}

export default function WhoIsOffCalendar({ refreshKey }) {
  const [month, setMonth] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setErr(null);
    api
      .get("/api/crm/days-off/month", { params: { month: month ?? undefined } })
      .then(({ data: body }) => !cancelled && setData(body))
      .catch((e) => !cancelled && setErr(errorText(e, "Unable to load who is off.")))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [month, refreshKey, retry]);

  const admin = data?.is_admin;
  const todayCell = data?.days.find((d) => d.day === data.today);
  const offToday = todayCell?.people.filter((p) => p.status === "approved") ?? [];
  const weeks = data ? weeksOf(data.days) : [];
  const anyone = data?.days.some((d) => d.people.length > 0 || d.holiday);
  const thisMonth = data?.today.slice(0, 7);

  return (
    <section className="woc" aria-labelledby="woc-title">
      <div className="woc__bar">
        <h3 className="lv__h3" id="woc-title">
          {admin ? "Who is off or on activity" : "My days off and activity"}
          {data && <span className="woc__month"> · {monthText(data.month)}</span>}
        </h3>
        <div className="woc__nav">
          <button
            type="button"
            className="rep__btn rep__btn--sm"
            disabled={!data || loading}
            onClick={() => setMonth(data.previous)}
            aria-label={data ? `Show ${monthText(data.previous)}` : "Show previous month"}
          >
            ‹ Previous
          </button>
          {data && data.month !== thisMonth && (
            <button
              type="button"
              className="rep__btn rep__btn--sm"
              disabled={loading}
              onClick={() => setMonth(thisMonth)}
            >
              This month
            </button>
          )}
          <button
            type="button"
            className="rep__btn rep__btn--sm"
            disabled={!data || loading}
            onClick={() => setMonth(data.next)}
            aria-label={data ? `Show ${monthText(data.next)}` : "Show next month"}
          >
            Next ›
          </button>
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

      {!err && !data && <div className="rep__row asg__skeleton woc__skeleton" />}

      {!err && data && (
        <>
          {admin && data.month === thisMonth && (
            <p className="woc__today-line" role="status">
              {todayCell?.holiday
                ? `Today is a holiday · ${todayCell.holiday}.`
                : offToday.length
                  ? `Not visiting doctors today: ${offToday
                      .map(
                        (p) =>
                          `${p.full_name} (${[
                            p.category === "activity" ? "activity" : "leave",
                            p.portion === "half" ? "half day" : null,
                          ]
                            .filter(Boolean)
                            .join(", ")})`,
                      )
                      .join(", ")}. Their doctors may need someone else.`
                  : "Everyone is working today."}
            </p>
          )}
          <div className="woc__scroll" aria-busy={loading}>
            <table className="woc__table">
              <caption className="woc__sr">
                {admin ? "Staff leave, activity and holidays" : "Your leave, activity and holidays"}{" "}
                in {monthText(data.month)}. Sundays are not shown.
              </caption>
              <thead>
                <tr>
                  {WEEKDAYS.map((w) => (
                    <th key={w} scope="col">
                      {w}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={week.find(Boolean).day}>
                    {week.map((day, i) => (
                      <DayCell key={day?.day ?? `blank-${i}`} day={day} today={data.today} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!anyone && (
            <p className="rep__hint">
              {admin
                ? `No leave, activity or holidays in ${monthText(data.month)}.`
                : `You have no leave or activity and there are no holidays in ${monthText(data.month)}.`}
            </p>
          )}
        </>
      )}
    </section>
  );
}
