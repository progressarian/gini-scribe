import { Tile } from "../giniflow/lab/LabStageTiles";

export default function StateTiles({ states, counts, loading, value, onChange, label }) {
  return (
    <div className="stats lab-tiles" role="group" aria-label={label}>
      {states.map(({ key, ...tile }) => (
        <Tile
          key={key}
          {...tile}
          ready={Boolean(counts)}
          loading={loading}
          value={counts?.[key] ?? 0}
          pressed={value === key}
          onPress={() => onChange(key)}
        />
      ))}
    </div>
  );
}
