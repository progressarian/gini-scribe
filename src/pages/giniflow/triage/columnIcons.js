import {
  CircleCheck,
  FileQuestion,
  Hourglass,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
} from "lucide-react";

export const COLUMN_ICONS = {
  worse_out_of_range: TriangleAlert,
  worse_in_range: TrendingUp,
  getting_better: TrendingDown,
  in_control: CircleCheck,
  no_reports: FileQuestion,
  uncategorised: Hourglass,
};
