import { CircleCheck, FileQuestion, TrendingDown, TrendingUp, TriangleAlert } from "lucide-react";
import { Ico } from "../flowIcons";

const CATEGORY = {
  worse_out_of_range: { icon: TriangleAlert, label: "HbA1c: Worse — out of range" },
  worse_in_range: { icon: TrendingUp, label: "HbA1c: Worse — still in range" },
  getting_better: { icon: TrendingDown, label: "HbA1c: Getting better" },
  in_control: { icon: CircleCheck, label: "HbA1c: In control" },
  no_reports: { icon: FileQuestion, label: "HbA1c: No reports" },
};

export default function CategoryIcon({ category, size = 11 }) {
  const meta = CATEGORY[category];
  if (!meta) return null;
  return (
    <span
      className={`cat-ico cat-${category}`}
      role="img"
      aria-label={meta.label}
      title={meta.label}
    >
      <Ico icon={meta.icon} size={size} />
    </span>
  );
}
