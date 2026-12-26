import { ChevronDown, ChevronUp } from "lucide-react";
import Ico from "./Ico";

export default function StationTilesToggle({ open, onToggle, controls }) {
  return (
    <button
      type="button"
      className="station-bar-btn"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onToggle}
    >
      <Ico as={open ? ChevronUp : ChevronDown} /> {open ? "Hide counts" : "Show counts"}
    </button>
  );
}
