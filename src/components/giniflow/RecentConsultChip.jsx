import { RotateCcw } from "lucide-react";
import Ico from "./Ico";

const dateText = (iso) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export const recentConsultText = (recent) => {
  if (!recent) return "";
  if (!recent.date) return "Booked as a follow-up within 3 days of the last consultation";
  const by = recent.doctor ? ` by ${recent.doctor}` : "";
  return `Last consulted on ${dateText(recent.date)}${by} — back within 3 days`;
};

export default function RecentConsultChip({ recent, detail = false, className = "" }) {
  if (!recent) return null;
  const title = recentConsultText(recent);
  return (
    <span
      className={`stab-chip rc-chip ${className}`.trim()}
      title={title}
      data-testid="recent-consult-chip"
    >
      <Ico as={RotateCcw} size={11} />
      Within 3 days
      {detail && recent.date && (
        <span className="stab-why">
          {` · seen ${dateText(recent.date)}${recent.doctor ? ` · ${recent.doctor}` : ""}`}
        </span>
      )}
    </span>
  );
}
