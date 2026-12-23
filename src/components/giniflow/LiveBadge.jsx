const STATUS = {
  failed: {
    label: "Not updated",
    hint: "The latest information could not be loaded. Try again.",
  },
  stale: {
    label: "Reconnecting…",
    hint: "Connection lost — trying again. What you see may be a little out of date.",
  },
};

export default function LiveBadge({ stale = false, failed = false, className = "rail-live" }) {
  const status = failed ? STATUS.failed : stale ? STATUS.stale : null;
  if (!status) return null;
  return (
    <span className={`${className} is-stale`} role="status" title={status.hint}>
      <span className="live-dot dead" aria-hidden="true" /> {status.label}
    </span>
  );
}
