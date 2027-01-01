import { LoaderCircle } from "lucide-react";
import "./TableLoading.css";

export default function TableLoading({ loading }) {
  if (!loading) return null;
  return (
    <div className="tload" role="status">
      <span className="tload__badge">
        <LoaderCircle className="tload__spin" size={13} aria-hidden="true" />
        Loading…
      </span>
    </div>
  );
}
