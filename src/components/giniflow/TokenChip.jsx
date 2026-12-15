import { isEmergencyToken } from "../../../shared/giniflowStatus.js";
import "./tokenQueue.css";

export default function TokenChip({ token, className = "" }) {
  if (token == null) return null;
  const emergency = isEmergencyToken(token);
  return (
    <span
      className={`tok-chip ${emergency ? "tok-chip--emergency" : ""} ${className}`.trim()}
      title={
        emergency
          ? `Token ${token} — emergency, seen before everyone else`
          : `Token ${token} — seen by the Chief Endocrinologist in token order`
      }
    >
      {emergency ? `Emergency · Token ${token}` : `Token ${token}`}
    </span>
  );
}
