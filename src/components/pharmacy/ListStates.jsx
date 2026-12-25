import { Inbox, TriangleAlert } from "lucide-react";
import Ico from "../giniflow/Ico";
import LoadingRows from "../giniflow/LoadingRows";

export function ListEmpty({ icon = Inbox, action, role, children }) {
  return (
    <div className="phs-empty" role={role}>
      <span className="phs-empty__icon">
        <Ico as={icon} size={20} />
      </span>
      <p>{children}</p>
      {action ? (
        <button
          type="button"
          className={`flow-btn flow-btn-${action.primary ? "primary" : "ghost"}`}
          onClick={action.onClick}
        >
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

export function ListFailed({ onRetry, children }) {
  return (
    <ListEmpty
      icon={TriangleAlert}
      role="alert"
      action={{ label: "Try again", onClick: () => onRetry() }}
    >
      {children}
    </ListEmpty>
  );
}

export function ListLoading({ children, rows = 5 }) {
  return <LoadingRows label={children} type="table" rows={rows} className="phs-loading" />;
}
