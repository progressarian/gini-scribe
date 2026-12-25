import { MEMBERSHIP_APPOINTMENT_FILTERS, MEMBERSHIP_SORTS } from "../../../../shared/billingVocab";
import Dropdown from "../../ui/Dropdown";

const optionsOf = (choices) => choices.map(({ key, label }) => ({ value: key, label }));
const APPOINTMENTS = [
  { value: "", label: "All appointments" },
  ...optionsOf(MEMBERSHIP_APPOINTMENT_FILTERS),
];
const SORTS = optionsOf(MEMBERSHIP_SORTS);

export default function MembershipFilters({ filters, onChange }) {
  const pick = (key) => (value) => onChange({ ...filters, [key]: value });
  return (
    <div
      className="flow-root fset bill-ui brpt-filters"
      role="search"
      aria-label="Membership filters"
    >
      <Dropdown
        ariaLabel="Appointments"
        value={filters.appointments}
        options={APPOINTMENTS}
        onChange={pick("appointments")}
      />
      <Dropdown ariaLabel="Sort" value={filters.sort} options={SORTS} onChange={pick("sort")} />
    </div>
  );
}
