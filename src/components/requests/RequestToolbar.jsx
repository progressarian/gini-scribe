import { useEffect, useState } from "react";
import { X } from "lucide-react";
import DatePicker from "../DatePicker.jsx";
import Dropdown from "../ui/Dropdown";
import FilterPopover from "../ui/FilterPopover";
import SearchBox from "../ui/SearchBox";

const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

const rangeText = (from, to) =>
  from && to
    ? `${shortDate(from)} to ${shortDate(to)}`
    : from
      ? `from ${shortDate(from)}`
      : `up to ${shortDate(to)}`;

const optionLabel = (field, value) =>
  field.options.find((o) => String(o.value) === String(value))?.label ?? value;

const NAMES = { search: "Search patients", filters: "Filters", chips: "Filters in use" };

// Search, one Filters button and a chip for everything narrowing the list. The
// filters sit in the popup, so the chips are what tells staff why a request
// they expect is not on screen. The first field (the status) always has a chip:
// the list never opens on "all".
//
// A field is { key, label, options } or, for a date range, { label, range: [from, to] }.
export default function RequestToolbar({
  fields,
  values,
  defaults,
  onChange,
  q,
  onSearch,
  count,
  names = NAMES,
}) {
  const [draft, setDraft] = useState(values);
  useEffect(() => setDraft(values), [values]);
  const setDraftKey = (key) => (value) => setDraft((d) => ({ ...d, [key]: value || "" }));

  const changed = (field) =>
    field.range
      ? field.range.some((key) => values[key] !== defaults[key])
      : values[field.key] !== defaults[field.key];
  const active = fields.filter(changed);
  const reset = (field) =>
    onChange({
      ...values,
      ...Object.fromEntries((field.range ?? [field.key]).map((key) => [key, defaults[key]])),
    });

  return (
    <div className="dcr-bar">
      <div className="dcr-search">
        <SearchBox
          alwaysOpen
          value={q}
          onChange={onSearch}
          label={names.search}
          placeholder="Search name, file no or phone"
        />
      </div>
      <FilterPopover
        activeCount={active.length}
        label={names.filters}
        title="Filter requests"
        onApply={() => onChange(draft)}
        onReset={() => setDraft(defaults)}
        onClose={() => setDraft(values)}
      >
        {fields.map((field) =>
          field.range ? (
            <div key={field.label} className="dcr-range" role="group" aria-label={field.label}>
              <div className="fpop__fld">
                <span>{field.label}: from</span>
                <DatePicker
                  value={draft[field.range[0]]}
                  maxDate={draft[field.range[1]] || undefined}
                  placeholder="Any day"
                  ariaLabel={`${field.label}: from`}
                  onChange={setDraftKey(field.range[0])}
                />
              </div>
              <div className="fpop__fld">
                <span>To</span>
                <DatePicker
                  value={draft[field.range[1]]}
                  minDate={draft[field.range[0]] || undefined}
                  placeholder="Any day"
                  ariaLabel={`${field.label}: to`}
                  onChange={setDraftKey(field.range[1])}
                />
              </div>
            </div>
          ) : (
            <div key={field.key} className="fpop__fld">
              <span>{field.label}</span>
              <Dropdown
                ariaLabel={field.label}
                value={draft[field.key]}
                options={field.options}
                onChange={setDraftKey(field.key)}
              />
            </div>
          ),
        )}
      </FilterPopover>
      <ul className="dcr-chips" aria-label={names.chips}>
        {fields
          .filter((field, i) => i === 0 || changed(field))
          .map((field) => {
            const text = field.range
              ? rangeText(values[field.range[0]], values[field.range[1]])
              : optionLabel(field, values[field.key]);
            return (
              <li key={field.label} className="dcr-chip">
                <span>{field.label}:</span> <strong>{text}</strong>
                {changed(field) && (
                  <button
                    type="button"
                    aria-label={`Remove filter ${field.label}: ${text}`}
                    onClick={() => reset(field)}
                  >
                    <X size={13} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
      </ul>
      {(active.length > 0 || q.trim()) && (
        <button
          type="button"
          className="dcr-clear"
          onClick={() => {
            onChange(defaults);
            onSearch("");
          }}
        >
          Clear filters
        </button>
      )}
      {count != null && (
        <span className="dcr-count" role="status">
          {count} {count === 1 ? "request" : "requests"}
        </span>
      )}
    </div>
  );
}
