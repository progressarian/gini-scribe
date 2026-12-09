export default function QueueSkeleton({ rows = 6, label = "Loading patients" }) {
  return (
    <div className="sq-skel" role="status" aria-live="polite" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div className="sq-skel-row" key={i} aria-hidden="true">
          <span className="sq-skel-bar sq-skel-name" />
          <span className="sq-skel-bar sq-skel-meta" />
        </div>
      ))}
    </div>
  );
}
