import Checkbox from "../../ui/Checkbox";
import { plural } from "./analyzerDisplay";

export default function ReviewToolbar({
  ready,
  picked,
  patients,
  attention,
  leftOut,
  compact,
  onCompact,
  onSelect,
  onVerify,
  busy,
}) {
  const allPicked = ready.length > 0 && ready.every((id) => picked.includes(id));
  return (
    <div className="arv-toolbar" role="group" aria-label="Verify several patients">
      <label className="arv-toolbar__pick">
        <Checkbox
          checked={allPicked}
          indeterminate={picked.length > 0 && !allPicked}
          disabled={busy || !ready.length}
          onChange={onSelect}
        />
        Select all ready ({ready.length})
      </label>
      <span className="arv-muted" role="status">
        {attention
          ? `${plural(attention, "selected result")} cannot be verified together. Handle ${attention === 1 ? "it" : "them"} on the patient's own card.`
          : picked.length
            ? `${plural(picked.length, "result")} for ${plural(patients, "patient")} selected`
            : leftOut
              ? `${plural(leftOut, "result")} not ready: the reason is on the patient's card`
              : ""}
      </span>
      <label className="arv-toolbar__compact">
        <Checkbox checked={compact} onChange={onCompact} />
        Compact view
      </label>
      <button
        type="button"
        className="st-btn st-btn-grn"
        disabled={busy || attention > 0 || !(picked.length || ready.length)}
        onClick={() => onVerify(picked.length ? picked : ready)}
      >
        {picked.length
          ? `Verify selected for ${plural(patients, "patient")}`
          : `Verify all ready (${ready.length})`}
      </button>
    </div>
  );
}
