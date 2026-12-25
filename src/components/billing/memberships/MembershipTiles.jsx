import { CalendarClock, CalendarDays, IdCard } from "lucide-react";
import { Tile } from "../../giniflow/lab/LabStageTiles";

export default function MembershipTiles({ totals }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label="Totals for these memberships">
      <Tile
        ready
        icon={IdCard}
        tone="received"
        label="Members"
        sub="cards in this list"
        value={totals.cards}
      />
      <Tile
        ready
        icon={CalendarClock}
        tone="results"
        label="Members booked"
        sub="with a pending appointment"
        value={totals.with_pending}
      />
      <Tile
        ready
        icon={CalendarDays}
        tone="collected"
        label="Appointments"
        sub="still pending"
        value={totals.pending_appointments}
      />
    </div>
  );
}
