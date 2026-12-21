import "./HomeCollectionDayNotice.css";

const MESSAGES = {
  full: "This day is full for home collection.",
  over: "This day is over the allowed number. You can still approve it.",
};

export default function HomeCollectionDayNotice({ day, fullHint = "" }) {
  if (day.loading) {
    return (
      <p className="hcd" role="status">
        Checking bookings for this day…
      </p>
    );
  }
  if (day.failed) {
    return (
      <p className="hcd hcd--over" role="alert">
        Couldn&apos;t load the bookings for this day. The limit is still checked when you approve.
      </p>
    );
  }
  if (!day.ready) return null;
  const tone = day.full ? "full" : day.over ? "over" : "open";
  const facts = [
    `${day.count} booked`,
    day.allowedPerDay && `allowed ${day.allowedPerDay}`,
    day.maxPerDay && `max ${day.maxPerDay}`,
  ].filter(Boolean);
  return (
    <p className={`hcd hcd--${tone}`} role={tone === "open" ? "status" : "alert"}>
      <strong>{facts.join(" · ")}</strong>
      {MESSAGES[tone] && (
        <span>
          {MESSAGES[tone]}
          {day.full && fullHint ? ` ${fullHint}` : ""}
        </span>
      )}
    </p>
  );
}
