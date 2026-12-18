import MachineIcon from "./MachineIcon";
import { useCallback, useState } from "react";
import FilterPopover from "../ui/FilterPopover";

const pickedLabel = (machines, selected) =>
  machines
    .filter((m) => selected.includes(m.id))
    .map((m) => m.name)
    .join(", ") || "All tests";

export default function MachineTestPicker({ machines, selected, onChange }) {
  const [draft, setDraft] = useState(null);
  const chosen = draft ?? selected;
  const discard = useCallback(() => setDraft(null), []);
  const toggle = (id) =>
    setDraft(chosen.includes(id) ? chosen.filter((other) => other !== id) : [...chosen, id]);
  return (
    <div className="fset__field mrep-tests" role="group" aria-label="Tests">
      <span className="mrep-tests__label">Tests</span>
      <FilterPopover
        label={pickedLabel(machines, selected)}
        title="Choose tests"
        hint="Shows patients who had any of the ticked tests. Tick none for all tests."
        activeCount={selected.length}
        applyLabel="Apply"
        onApply={() => {
          if (draft) onChange(draft);
        }}
        onClose={discard}
        onReset={() => setDraft([])}
      >
        {machines.map((m) => (
          <label key={m.id} className="mrep-tests__option">
            <input type="checkbox" checked={chosen.includes(m.id)} onChange={() => toggle(m.id)} />
            <MachineIcon id={m.id} /> {m.name}
          </label>
        ))}
      </FilterPopover>
    </div>
  );
}
