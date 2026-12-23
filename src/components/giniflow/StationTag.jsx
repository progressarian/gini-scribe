import Ico from "./Ico";
import { initials } from "./lab/labDisplay";

export function Avatar({ name }) {
  return (
    <span className="rx-av" aria-hidden="true">
      {initials(name)}
    </span>
  );
}

export default function StationTag({ tone, icon, children }) {
  return (
    <span className={`badge b-${tone}`}>
      {icon && <Ico as={icon} size={12} />}
      <span>{children}</span>
    </span>
  );
}
