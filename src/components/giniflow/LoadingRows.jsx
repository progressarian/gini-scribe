import Shimmer from "../Shimmer";
import "./LoadingRows.css";

export default function LoadingRows({
  label,
  type = "list",
  rows = 4,
  page = false,
  className = "",
}) {
  const classes = ["ld-rows", page && "ld-page", className].filter(Boolean).join(" ");
  return (
    <div className={classes} role="status" aria-busy="true">
      <span className="ld-label">{label}</span>
      <div aria-hidden="true">
        <Shimmer type={type} count={rows} />
      </div>
    </div>
  );
}

export function LoadingCount() {
  return (
    <>
      <span className="ld-rows ld-count" aria-hidden="true">
        <span className="shimmer" />
      </span>
      <span className="ld-label">loading</span>
    </>
  );
}
