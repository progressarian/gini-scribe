export function AppListSkeleton({ rows = 5 }) {
  return (
    <div className="app-skeleton" role="status" aria-label="Loading the list">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} />
      ))}
    </div>
  );
}

export function AppListError({ what, onRetry }) {
  return (
    <div className="app-state" role="alert">
      <strong>Could not load {what}</strong>
      <p>Check your connection and try again.</p>
      <button type="button" className="flow-btn flow-btn-ghost flow-btn-mini" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

export function AppListEmpty({ title, children }) {
  return (
    <div className="app-state">
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}
