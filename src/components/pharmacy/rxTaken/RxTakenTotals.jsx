import {
  CircleCheck,
  CircleX,
  ClipboardList,
  Hourglass,
  IndianRupee,
  TrendingUp,
} from "lucide-react";
import SummaryTiles from "../SummaryTiles";
import { inr } from "../format";
import { count, decided, share } from "./rxTakenText";
import "./rxCharts.css";

export default function RxTakenTotals({ data }) {
  const { totals, patients } = data;
  const averageBill = totals.taken ? Number(totals.amount) / totals.taken : 0;
  return (
    <SummaryTiles
      className="prc-tiles"
      tiles={[
        {
          icon: ClipboardList,
          label: "Prescriptions written",
          value: count(totals.prescriptions),
          note: `${count(patients)} patient${patients === 1 ? "" : "s"}`,
        },
        {
          icon: CircleCheck,
          label: "Took from us",
          value: count(totals.taken),
          note: `${share(totals.taken, decided(totals))} · with a pharmacy bill`,
        },
        {
          icon: CircleX,
          label: "Did not take",
          value: count(totals.not_taken),
          note: share(totals.not_taken, decided(totals)),
          tone: totals.not_taken ? "warn" : null,
        },
        {
          icon: Hourglass,
          label: "Still waiting",
          value: count(totals.waiting),
          note: "Today's visits not finished",
        },
        {
          icon: IndianRupee,
          label: "Billed, less returns",
          value: inr(totals.amount),
          note: averageBill ? `${inr(averageBill)} average` : "No bills in this period",
        },
        {
          icon: TrendingUp,
          label: "Possible extra billing",
          value: averageBill ? `About ₹${count(Math.round(averageBill * totals.not_taken))}` : "—",
          note: averageBill
            ? `${count(totals.not_taken)} not taken × ${inr(averageBill)} average bill`
            : "Needs at least one bill",
        },
      ]}
    />
  );
}
