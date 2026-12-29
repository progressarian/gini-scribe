import {
  BadgePercent,
  Calculator,
  Clock,
  HandCoins,
  IndianRupee,
  Receipt,
  TriangleAlert,
  User,
} from "lucide-react";
import InfoTip from "../../ui/InfoTip";
import CardIcon from "./CardIcon";
import { changeOf, count, money, rangeLabel } from "./dashboardText";
import Sparkline from "./Sparkline";

const ARROW = { 1: "▲", 0: "■", [-1]: "▼" };
const WORD = { 1: "up", 0: "same", [-1]: "down" };

export function Change({ current, previous, points, against, format = money }) {
  const change = changeOf(current, previous, { points });
  if (!change) return <span className="bdash-tile__change">Nothing in {against} to compare</span>;
  if (change.text === null) {
    return (
      <span className="bdash-tile__change">
        <span className="bdash-arrow" data-direction={change.direction} aria-hidden="true">
          {ARROW[change.direction]}
        </span>{" "}
        {change.direction < 0 ? "Down" : "Up"} from {format(change.from)} in {against}
      </span>
    );
  }
  return (
    <span className="bdash-tile__change">
      <span className="bdash-arrow" data-direction={change.direction} aria-hidden="true">
        {ARROW[change.direction]}
      </span>{" "}
      <span className="sr-only">{WORD[change.direction]}</span>
      {change.direction === 0 ? "Same as" : `${change.text} vs`} {against}
    </span>
  );
}

function Tile({
  icon,
  tone,
  label,
  value,
  hint,
  trend,
  children,
  onOpen,
  open,
  lead = false,
  moreIsGood = false,
}) {
  return (
    <div
      className={`bdash-tile${lead ? " bdash-tile--lead" : ""}${moreIsGood ? " bdash-tile--upgood" : ""}${onOpen ? " bdash-tile--open" : ""}${open ? " is-open" : ""}`}
      role="group"
      aria-label={label}
    >
      <div className="bdash-tile__head">
        <CardIcon icon={icon} tone={tone} />
        <span className="bdash-tile__label">{label}</span>
        <InfoTip label={label}>{hint}</InfoTip>
      </div>
      <div className="bdash-tile__value">{value}</div>
      {children}
      <Sparkline values={trend} />
      {onOpen ? (
        <button
          type="button"
          className="bdash-tile__more"
          aria-expanded={open}
          aria-controls="bdash-pending-detail"
          onClick={onOpen}
        >
          {open ? "Hide details" : "See details ›"}
        </button>
      ) : null}
    </div>
  );
}

const discountParts = (now) =>
  `Rules ${money(now.rule_discount)} · Category rates ${money(now.category_reduction)} · Written off ${money(now.written_off)}`;

export default function KpiTiles({ data, pendingOpen = false, onTogglePending = null }) {
  const now = data.kpis.current;
  const was = data.kpis.previous;
  const trendOf = (key) => data.rows.map((row) => row[key]);
  const against = rangeLabel(data.previous_range.from, data.previous_range.to);
  const compare = (key, extra = {}) => (
    <Change current={now[key]} previous={was[key]} against={against} {...extra} />
  );
  return (
    <section className="bdash-tiles" aria-label="Headline figures">
      <Tile
        icon={IndianRupee}
        tone="reported"
        label="Net revenue"
        lead
        moreIsGood
        trend={trendOf("net_revenue")}
        value={money(now.net_revenue)}
        hint="What patients owe on bills dated in this period (final bills and fully paid drafts), less credit notes. CGHS claims are not included."
      >
        {compare("net_revenue")}
        {now.not_final_bills ? (
          <span className="bdash-tile__change">
            Includes {money(now.not_final_revenue)} on {count(now.not_final_bills)} paid{" "}
            {now.not_final_bills === 1 ? "bill" : "bills"} not finalised yet
          </span>
        ) : null}
      </Tile>
      <Tile
        icon={HandCoins}
        tone="collected"
        label="Collected"
        lead
        moreIsGood
        trend={trendOf("collected")}
        value={money(now.collected)}
        hint="Money taken in this period by every mode, less refunds paid back — whichever bill it was for"
      >
        {compare("collected")}
      </Tile>
      <Tile
        icon={Clock}
        tone="results"
        label="Pending"
        lead
        value={money(now.pending)}
        onOpen={onTogglePending}
        open={pendingOpen}
        hint="Net revenue − collected. Negative means more came in than was billed: earlier dues paid, or extra kept as deposit."
      >
        <span className="bdash-tile__change">
          {now.pending < 0 ? "More collected than billed" : "Billed but not yet collected"}
        </span>
      </Tile>
      <Tile
        icon={BadgePercent}
        tone="received"
        label="Discount"
        lead
        trend={trendOf("discount")}
        value={money(now.discount)}
        hint="Everything patients were not charged: discount rules (automatic, code, manual), lower category rates (CGHS and other price lists, against the base price) and amounts written off. CGHS claims are not a discount — they are still owed."
      >
        <span className="bdash-tile__change">
          {now.discount_pct === null ? "No charges" : `${now.discount_pct}% of charges`}
        </span>
        <span className="bdash-tile__change bdash-tile__oneline" title={discountParts(now)}>
          {discountParts(now)}
        </span>
        {compare("discount_pct", { points: true })}
      </Tile>
      <Tile
        icon={Receipt}
        tone="all"
        label="Bills"
        trend={trendOf("bills")}
        value={count(now.bills)}
        hint="Final bills and fully paid drafts, not counting credit notes"
      >
        <span className="bdash-tile__change">
          {now.credit_notes
            ? `${count(now.credit_notes)} credit ${now.credit_notes === 1 ? "note" : "notes"}`
            : "No credit notes"}
        </span>
        {compare("bills", { format: count })}
      </Tile>
      <Tile
        icon={Calculator}
        tone="collected"
        label="Average bill"
        moreIsGood
        value={now.avg_bill === null ? "—" : money(now.avg_bill)}
        hint="Net revenue ÷ bills"
      >
        {compare("avg_bill")}
      </Tile>
      <Tile
        icon={User}
        tone="home"
        label="Revenue per patient"
        moreIsGood
        value={now.rev_per_patient === null ? "—" : money(now.rev_per_patient)}
        hint="Net revenue ÷ patients billed"
      >
        <span className="bdash-tile__change">
          {count(now.patients)} {now.patients === 1 ? "patient" : "patients"}
        </span>
        {compare("rev_per_patient")}
      </Tile>
      <Tile
        icon={TriangleAlert}
        tone="results"
        label="Unpaid after finalising"
        value={money(data.dues.outstanding)}
        hint="Outstanding on final bills up to the end date, as of now — the Dues register's figure"
      >
        <span className="bdash-tile__change">
          {count(data.dues.bills)} {data.dues.bills === 1 ? "bill" : "bills"}, as of now
        </span>
      </Tile>
    </section>
  );
}
