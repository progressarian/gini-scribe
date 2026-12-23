import {
  DEFAULT_RX_SECTION_ORDER,
  RX_SECTIONS,
  normalizeRxSectionOrder,
} from "../../../shared/rxSections.js";
import InfoTip from "../ui/InfoTip.jsx";
import SortableList from "./SortableList.jsx";

const LABELS = Object.fromEntries(RX_SECTIONS.map(({ id, label }) => [id, label]));
const labelOf = (id) => LABELS[id];

export default function RxSectionOrder({ order, onChange }) {
  const sections = normalizeRxSectionOrder(order);
  const isDefault = sections.join() === DEFAULT_RX_SECTION_ORDER.join();

  return (
    <fieldset className="rxf__group">
      <legend className="rxf__legend">Section order</legend>
      <InfoTip label="ordering sections">
        Drag a section to where it should print. A section with nothing recorded for the patient is
        left out. Admission advice always stays at the top.
      </InfoTip>
      <SortableList
        items={sections}
        idOf={(id) => id}
        labelOf={labelOf}
        onChange={onChange}
        renderItem={labelOf}
      />
      <button
        type="button"
        className="rxf__add"
        disabled={isDefault}
        onClick={() => onChange(DEFAULT_RX_SECTION_ORDER)}
      >
        Reset to the standard order
      </button>
    </fieldset>
  );
}
