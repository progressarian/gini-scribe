import HomeCollectionDatePicker from "../giniflow/HomeCollectionDatePicker.jsx";
import { collectionDateOf } from "../../../shared/homeCollection.js";
import "./HomeCollectionDateCell.css";

const todayIst = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

const day = (value) => String(value || "").slice(0, 10);

const shortDay = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });

const stamp = (iso) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Kolkata",
  });

function GivenLabDate({ date, dayBefore, passed }) {
  return (
    <div>
      <span className="hc-date__label">Our lab date</span>
      <span className={`hc-date__given${date ? "" : " is-unset"}`}>
        {date ? <time dateTime={date}>{shortDay(date)}</time> : "Not given"}
      </span>
      {date && (dayBefore || passed) ? (
        <span className="hc-date__by">{passed ? "Date has passed" : "Day before the visit"}</span>
      ) : null}
    </div>
  );
}

export default function HomeCollectionDateCell({ row, disabled, title, onChange }) {
  const given = day(row.given_lab_date);
  if (!row.home_collection && !given) return null;
  const today = todayIst();
  const plan = day(row.preferred_date || row.appointment_date);
  const ours = given || (plan >= today ? collectionDateOf({ plan_date: plan }) : "");
  const ourDate = (
    <GivenLabDate date={ours} dayBefore={!given} passed={Boolean(ours) && ours < today} />
  );
  if (!row.home_collection) return <div className="hc-date">{ourDate}</div>;

  const chosen = day(row.home_collection_date);
  const refused = Boolean(row.home_collection_refused_at);
  const collected = !["not_collected", undefined, null].includes(row.home_sample_status);
  const lockedFor = refused
    ? "The patient refused home collection"
    : collected
      ? "The sample is already collected"
      : title;
  return (
    <div className="hc-date" title={lockedFor}>
      {ourDate}
      <div>
        <span className="hc-date__label">Patient prefers</span>
        <HomeCollectionDatePicker
          value={chosen}
          patientId={row.patient_id}
          disabled={disabled || refused || collected}
          label={`Home collection date the patient prefers, ${row.patient_name}`}
          onChange={(value) => onChange(value || null)}
        />
        {chosen && row.home_collection_date_by ? (
          <span className="hc-date__by">
            Set by {row.home_collection_date_by}
            {row.home_collection_date_at ? ` · ${stamp(row.home_collection_date_at)}` : ""}
          </span>
        ) : null}
      </div>
    </div>
  );
}
