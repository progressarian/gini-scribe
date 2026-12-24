import Dropdown from "../ui/Dropdown";

export default function CategorySelect({ id, value, categories, onChange, label }) {
  return (
    <Dropdown
      id={id}
      className="mord__select"
      ariaLabel={label}
      value={value}
      options={categories.map((c) => ({ value: c.id, label: c.label || "Unnamed category" }))}
      onChange={onChange}
    />
  );
}
