import { House, Layers, ListChecks } from "lucide-react";
import Ico from "../Ico";
import { LoadingCount } from "../LoadingRows";
import { STAGE_ICONS, countOf } from "./labDisplay";

export function Tile({ ready, loading, icon, tone, value, label, sub, pressed, onPress }) {
  const Box = onPress ? "button" : "div";
  const press = onPress ? { type: "button", "aria-pressed": pressed, onClick: onPress } : {};
  return (
    <Box
      {...press}
      className={`stat lab-tile${ready && value ? "" : " is-zero"}${pressed ? " is-on" : ""}`}
      data-tone={tone}
    >
      <span className="lab-tile__icon">
        <Ico as={icon} size={16} />
      </span>
      <span className="lab-tile__text">
        <span className="sl">{label}</span>
        {sub ? <span className="ss">{sub}</span> : null}
      </span>
      <span className="sv">
        {ready ? (
          value
        ) : loading ? (
          <LoadingCount />
        ) : (
          <>
            <span aria-hidden="true">–</span>
            <span className="sr-only">count not available</span>
          </>
        )}
      </span>
    </Box>
  );
}

export function FilterTiles({ label, ready, loading, tiles, value, onChange }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label={label}>
      {tiles.map((tile) => (
        <Tile
          key={tile.key}
          ready={ready}
          loading={loading}
          icon={tile.icon}
          tone={tile.tone}
          value={tile.count}
          label={tile.label}
          sub={tile.sub}
          pressed={value === tile.key}
          onPress={() => onChange(value === tile.key ? "all" : tile.key)}
        />
      ))}
    </div>
  );
}

export default function LabStageTiles({
  ready,
  loading,
  rungs,
  counts,
  cases,
  total,
  showTests,
  tests,
  filter,
  onFilter,
  home,
  homeOnly,
  onHomeOnly,
}) {
  return (
    <div className="stats lab-tiles" role="group" aria-label="Filter the lab queue">
      <Tile
        ready={ready}
        loading={loading}
        icon={Layers}
        tone="all"
        value={total}
        label="All"
        sub="every stage"
        pressed={!homeOnly && filter === "all"}
        onPress={() => onFilter("all")}
      />
      {rungs.map((rung) => {
        const on = !homeOnly && filter === rung.filter;
        const value = counts[rung.filter] ?? 0;
        const caseCount = cases[rung.bucket] ?? 0;
        return (
          <Tile
            key={rung.key}
            ready={ready}
            loading={loading}
            icon={STAGE_ICONS[rung.key]}
            tone={rung.key}
            value={value}
            label={rung.statLabel}
            sub={caseCount > value ? countOf(caseCount, "case") : rung.statSub}
            pressed={on}
            onPress={() => onFilter(on ? "all" : rung.filter)}
          />
        );
      })}
      {showTests && (
        <Tile
          ready={ready && !!tests}
          loading={loading}
          icon={ListChecks}
          tone="reported"
          value={tests?.done}
          label="Tests done"
          sub={tests ? `of ${countOf(tests.total, "test")}` : "results in"}
        />
      )}
      {home && (
        <>
          <Tile
            ready={ready}
            loading={loading}
            icon={House}
            tone="home"
            value={home.homeCollected}
            label="Home collected"
            sub="today"
          />
          <Tile
            ready={ready}
            loading={loading}
            icon={House}
            tone="home"
            value={home.homePending}
            label="Home pending"
            sub="not collected yet"
            pressed={homeOnly}
            onPress={onHomeOnly}
          />
        </>
      )}
    </div>
  );
}
