import "./Shimmer.css";

const TABLE_CELLS = ["name", "detail", "date", "amount", "status"];

/**
 * Shimmer skeleton loading component
 *
 * @param {"lines"|"list"|"chat"|"thread"|"stats"|"cards"|"table"|"page"} type
 * @param {number} count - number of items to render
 */
export default function Shimmer({ type = "lines", count = 3 }) {
  const items = Array.from({ length: count });

  if (type === "stats") {
    return (
      <div className="shimmer-stats">
        {items.map((_, i) => (
          <div key={i} className="shimmer-stat-card">
            <div className="shimmer shimmer-stat-icon" />
            <div className="shimmer shimmer-stat-value" />
            <div className="shimmer shimmer-stat-label" />
          </div>
        ))}
      </div>
    );
  }

  if (type === "page") {
    return (
      <div className="shimmer-page">
        <div className="shimmer-page-bar">
          <div className="shimmer shimmer-page-title" />
          <div className="shimmer shimmer-page-action" />
        </div>
        <Shimmer type="stats" count={4} />
        <div className="shimmer-page-panel">
          <Shimmer type="table" count={count} />
        </div>
      </div>
    );
  }

  if (type === "list") {
    return (
      <div className="shimmer-list">
        {items.map((_, i) => (
          <div key={i} className="shimmer-list-item">
            <div className="shimmer-list-content">
              <div className="shimmer shimmer-list-title" />
              <div className="shimmer shimmer-list-sub" />
            </div>
            <div className="shimmer shimmer-list-meta" />
            <div className="shimmer shimmer-list-action" />
          </div>
        ))}
      </div>
    );
  }

  if (type === "chat") {
    return (
      <div className="shimmer-list">
        {items.map((_, i) => (
          <div key={i} className="shimmer-list-item">
            <div className="shimmer shimmer-avatar" />
            <div className="shimmer-list-content">
              <div className="shimmer shimmer-list-title" />
              <div className="shimmer shimmer-list-sub" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (type === "thread") {
    return (
      <div className="shimmer-thread">
        {items.map((_, i) => (
          <div key={i} className="shimmer shimmer-bubble" />
        ))}
      </div>
    );
  }

  if (type === "cards") {
    return (
      <div className="shimmer-cards">
        {items.map((_, i) => (
          <div key={i} className="shimmer-card">
            <div className="shimmer-card-header">
              <div className="shimmer shimmer-card-title" />
              <div className="shimmer shimmer-card-tag" />
            </div>
            <div className="shimmer shimmer-card-body" />
            <div className="shimmer shimmer-card-body2" />
          </div>
        ))}
      </div>
    );
  }

  if (type === "table") {
    return (
      <div className="shimmer-table">
        {items.map((_, i) => (
          <div key={i} className="shimmer-table-row">
            {TABLE_CELLS.map((cell) => (
              <div key={cell} className="shimmer shimmer-table-cell" />
            ))}
          </div>
        ))}
      </div>
    );
  }

  // Default: lines
  return (
    <div className="shimmer-lines">
      {items.map((_, i) => (
        <div key={i} className="shimmer shimmer-line" />
      ))}
    </div>
  );
}
