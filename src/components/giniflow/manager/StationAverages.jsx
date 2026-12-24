const TONE = { red: "r", amber: "a", green: "g" };

export default function StationAverages({ stations }) {
  if (!stations.length) return null;
  return (
    <section className="perf" aria-label="Average time at each station today" tabIndex={0}>
      {stations.map((s) => {
        const tone = s.actualMinutes === null ? "n" : TONE[s.colour] || "g";
        return (
          <div
            className={`pf${s.station === "total_journey" ? " pf--total" : ""}`}
            key={s.station}
            data-tone={tone}
          >
            <div className="pf-name" title={s.label}>
              {s.label}
            </div>
            <div className="pf-val">
              {s.actualMinutes === null ? "—" : `${s.actualMinutes}m`}
              <span className="pf-sla">of {s.budgetMinutes}m</span>
            </div>
            <div className="pf-bar" aria-hidden="true">
              <div className="pf-fill" style={{ width: `${s.fillPct}%` }} />
            </div>
          </div>
        );
      })}
    </section>
  );
}
