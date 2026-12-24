import { useCallback, useState } from "react";
import { X } from "lucide-react";
import FilterPopover from "../ui/FilterPopover.jsx";
import Dropdown from "../ui/Dropdown.jsx";
import DatePicker from "../DatePicker.jsx";
import { PATIENT_CATEGORIES, categoryLabel } from "../../../shared/patientCategories.js";
import {
  BLOCKED_OPTIONS,
  DIAGNOSIS_MAX,
  EMPTY_PATIENT_FILTERS,
  MAX_FILTER_AGE,
  NO_SCHEME,
  NOT_SEEN_OPTIONS,
  PATIENT_SORTS,
  SEX_OPTIONS,
  VISIT_COUNT_OPTIONS,
  tidyPatientFilters,
} from "../../../shared/patientListFilters.js";
import "./PatientListFilters.css";

const any = (label, options) => [{ value: "", label }, ...options];
const labelOf = (options, value) => options.find((option) => option.value === value)?.label;

const schemeOptions = () => [
  { value: "", label: "Any scheme" },
  { value: NO_SCHEME, label: "General (no scheme)" },
  ...PATIENT_CATEGORIES.filter((c) => c.value).map(({ value, label }) => ({ value, label })),
];

const toAge = (text) => {
  const digits = text.replace(/\D/g, "").slice(0, 3);
  return digits && String(Math.min(MAX_FILTER_AGE, Number(digits)));
};

const shortDate = (iso) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const rangeText = (name, from, to, show = String) => {
  if (from && to) return `${name} ${show(from)} to ${show(to)}`;
  return from ? `${name} from ${show(from)}` : `${name} up to ${show(to)}`;
};

function activeChips(filters) {
  const chips = [
    filters.sex && { keys: ["sex"], label: filters.sex },
    (filters.age_min || filters.age_max) && {
      keys: ["age_min", "age_max"],
      label: rangeText("Age", filters.age_min, filters.age_max),
    },
    filters.scheme && {
      keys: ["scheme"],
      label: filters.scheme === NO_SCHEME ? "No scheme" : categoryLabel(filters.scheme),
    },
    filters.diagnosis && { keys: ["diagnosis"], label: `Diagnosis: ${filters.diagnosis}` },
    filters.visits && {
      keys: ["visits"],
      label: labelOf(VISIT_COUNT_OPTIONS, filters.visits),
    },
    filters.not_seen && {
      keys: ["not_seen"],
      label: labelOf(NOT_SEEN_OPTIONS, filters.not_seen),
    },
    (filters.visited_from || filters.visited_to) && {
      keys: ["visited_from", "visited_to"],
      label: rangeText("Visited", filters.visited_from, filters.visited_to, shortDate),
    },
    (filters.registered_from || filters.registered_to) && {
      keys: ["registered_from", "registered_to"],
      label: rangeText("Registered", filters.registered_from, filters.registered_to, shortDate),
    },
    filters.blocked && { keys: ["blocked"], label: labelOf(BLOCKED_OPTIONS, filters.blocked) },
  ];
  return chips.filter(Boolean);
}

function Choice({ label, value, options, onChange }) {
  return (
    <div className="fpop__fld">
      <span>{label}</span>
      <Dropdown value={value} options={options} onChange={onChange} ariaLabel={label} />
    </div>
  );
}

function DateRange({ label, from, to, onFrom, onTo }) {
  return (
    <div className="fpop__fld" role="group" aria-label={label}>
      <span>{label}</span>
      <div className="plf__pair">
        <DatePicker
          value={from}
          onChange={(v) => onFrom(v || "")}
          maxDate={to || undefined}
          placeholder="From"
          ariaLabel={`${label} from`}
          yearNav
        />
        <DatePicker
          value={to}
          onChange={(v) => onTo(v || "")}
          minDate={from || undefined}
          placeholder="To"
          ariaLabel={`${label} to`}
          yearNav
        />
      </div>
    </div>
  );
}

export function PatientFilterButton({ filters, canFilterBlocked, onChange }) {
  const [draft, setDraft] = useState(null);
  const shown = draft ?? filters;
  const discard = useCallback(() => setDraft(null), []);
  const set = (key) => (value) =>
    setDraft((current) => ({ ...(current ?? filters), [key]: value }));

  return (
    <FilterPopover
      title="Filter patients"
      activeCount={activeChips(filters).length}
      hint="Filters search all patients, not just the ones already loaded."
      onApply={() => {
        if (draft) onChange(tidyPatientFilters(draft));
      }}
      onClose={discard}
      onReset={() => {
        setDraft(null);
        onChange(EMPTY_PATIENT_FILTERS);
      }}
    >
      <div className="plf__pair">
        <Choice
          label="Sex"
          value={shown.sex}
          options={any("Any", SEX_OPTIONS)}
          onChange={set("sex")}
        />
        <div className="fpop__fld" role="group" aria-label="Age">
          <span>Age (years)</span>
          <div className="plf__pair">
            {[
              ["age_min", "From"],
              ["age_max", "To"],
            ].map(([key, text]) => (
              <input
                key={key}
                className="plf__input"
                inputMode="numeric"
                aria-label={`Age ${text.toLowerCase()}`}
                placeholder={text}
                value={shown[key]}
                onChange={(e) => set(key)(toAge(e.target.value))}
              />
            ))}
          </div>
        </div>
      </div>
      <label className="fpop__fld">
        <span>Diagnosis</span>
        <input
          className="plf__input"
          placeholder="For example, diabetes"
          maxLength={DIAGNOSIS_MAX}
          value={shown.diagnosis}
          onChange={(e) => set("diagnosis")(e.target.value)}
        />
      </label>
      <Choice
        label="Scheme"
        value={shown.scheme}
        options={schemeOptions()}
        onChange={set("scheme")}
      />
      <div className="plf__pair">
        <Choice
          label="Number of visits"
          value={shown.visits}
          options={any("Any", VISIT_COUNT_OPTIONS)}
          onChange={set("visits")}
        />
        <Choice
          label="Not seen recently"
          value={shown.not_seen}
          options={any("Any", NOT_SEEN_OPTIONS)}
          onChange={set("not_seen")}
        />
      </div>
      <DateRange
        label="Visited between"
        from={shown.visited_from}
        to={shown.visited_to}
        onFrom={set("visited_from")}
        onTo={set("visited_to")}
      />
      <DateRange
        label="Registered between"
        from={shown.registered_from}
        to={shown.registered_to}
        onFrom={set("registered_from")}
        onTo={set("registered_to")}
      />
      {canFilterBlocked && (
        <Choice
          label="Blocked"
          value={shown.blocked}
          options={any("All", BLOCKED_OPTIONS)}
          onChange={set("blocked")}
        />
      )}
    </FilterPopover>
  );
}

export function PatientSort({ value, onChange }) {
  return (
    <div className="plf__sort">
      <span aria-hidden="true">Sort by</span>
      <Dropdown value={value} options={PATIENT_SORTS} onChange={onChange} ariaLabel="Sort by" />
    </div>
  );
}

export function ActivePatientFilters({ filters, onChange, onClearAll }) {
  const chips = activeChips(filters);
  if (!chips.length) return null;
  const without = (keys) => ({
    ...filters,
    ...Object.fromEntries(keys.map((key) => [key, ""])),
  });
  return (
    <div className="plf__chips" role="group" aria-label="Active filters">
      {chips.map(({ keys, label }) => (
        <button
          key={keys[0]}
          type="button"
          className="plf__chip"
          aria-label={`Remove filter: ${label}`}
          onClick={() => onChange(without(keys))}
        >
          <span className="plf__chip-text" title={label}>
            {label}
          </span>
          <X size={12} aria-hidden="true" />
        </button>
      ))}
      <button type="button" className="plf__clear" onClick={onClearAll}>
        Clear all filters
      </button>
    </div>
  );
}
