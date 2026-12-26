import Ico from "../giniflow/Ico";
import { LoadingCount } from "../giniflow/LoadingRows";

export default function HomeStats({ tiles }) {
  return (
    <section className="hm-tiles" aria-label="Today at a glance">
      {tiles.map(({ label, value, hint, icon, tone, loading }) => (
        <div key={label} className="hm-tile" data-tone={tone} role="group" aria-label={label}>
          <span className="hm-tile__icon">
            <Ico as={icon} size={18} />
          </span>
          <div className="hm-tile__text">
            <span className="hm-tile__label">{label}</span>
            <span className="hm-tile__value">{loading ? <LoadingCount /> : (value ?? "—")}</span>
            <span className="hm-tile__hint">{hint}</span>
          </div>
        </div>
      ))}
    </section>
  );
}
