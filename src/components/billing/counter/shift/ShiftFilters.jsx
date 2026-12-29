import { useEffect, useId, useState } from "react";
import { COLLECTION_KINDS, DEPOSITS_LABEL, DUE_LABEL } from "../../../../../shared/billingVocab.js";
import useDebounced from "../../../../hooks/useDebounced";
import DatePicker from "../../../DatePicker";
import Dropdown from "../../../ui/Dropdown";
import SearchBox from "../../../ui/SearchBox";
import { PRESETS, shownRange } from "../../staff/rangeFilters";
import { SHIFT_MODE_LABEL } from "../lineText";

const KIND_LABEL = {
  ...SHIFT_MODE_LABEL,
  due: DUE_LABEL,
  pay_later: "Pay later",
  refund: "Refunds",
  deposit: DEPOSITS_LABEL,
  pharmacy: "Pharmacy bills",
  voided: "Voided receipts",
};

const KIND_OPTIONS = [
  { value: "", label: "All methods" },
  ...COLLECTION_KINDS.map((kind) => ({ value: kind, label: KIND_LABEL[kind] })),
];

const DATE_STYLE = {
  height: 34,
  padding: "0 30px 0 32px",
  borderRadius: 7,
  border: "1.5px solid #d1d9e0",
  fontSize: 13,
};

function RangeDate({ label, value, onChange, minDate, maxDate }) {
  const id = useId();
  return (
    <div className="shc-date">
      <label htmlFor={id}>{label}</label>
      <DatePicker
        id={id}
        value={value}
        onChange={onChange}
        minDate={minDate}
        maxDate={maxDate}
        clearable={false}
        style={DATE_STYLE}
      />
    </div>
  );
}

export default function ShiftFilters({ filters, update, today, problem, staffChoices }) {
  const [typed, setTyped] = useState(filters.q);
  const settled = useDebounced(typed, 300);

  useEffect(() => {
    if (settled.trim() !== filters.q) update({ q: settled.trim() });
  }, [settled]);

  useEffect(() => {
    if (!filters.q && settled === typed) setTyped("");
  }, [filters.q]);

  const filtered = Boolean(filters.q || filters.kind || filters.staff);

  const pick = (preset) =>
    update(
      preset.range
        ? { range: preset.key, from: "", to: "" }
        : { range: preset.key, from: filters.from, to: filters.to },
    );

  const clear = () => {
    setTyped("");
    update({ q: "", kind: "", staff: "" });
  };

  return (
    <div className="shc-filters" role="search" aria-label="Collections filters">
      <div className="shc-filters__row">
        <div className="shc-pills" role="group" aria-label="Dates">
          {PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className="shc-pill"
              aria-pressed={filters.range === preset.key}
              onClick={() => pick(preset)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {filters.range === "custom" ? (
          <>
            <RangeDate
              label="From"
              value={filters.from}
              maxDate={today}
              onChange={(from) => update({ range: "custom", from, to: filters.to })}
            />
            <RangeDate
              label="To"
              value={filters.to}
              minDate={filters.from || undefined}
              maxDate={today}
              onChange={(to) => update({ range: "custom", from: filters.from, to })}
            />
          </>
        ) : problem ? null : (
          <span className="shc-dates" role="status">
            {shownRange(filters)}
          </span>
        )}
      </div>
      <div className="shc-filters__row">
        <div className="shc-search">
          <SearchBox
            alwaysOpen
            value={typed}
            onChange={setTyped}
            label="Search collections"
            placeholder="Patient, UHID, phone, receipt, bill or reference"
          />
        </div>
        <Dropdown
          value={filters.kind}
          options={KIND_OPTIONS}
          onChange={(kind) => update({ kind })}
          ariaLabel="Method"
        />
        {staffChoices ? (
          <Dropdown
            value={filters.staff}
            options={[
              { value: "", label: "All receptionists" },
              ...staffChoices.map((person) => ({ value: String(person.id), label: person.name })),
            ]}
            onChange={(staff) => update({ staff })}
            ariaLabel="Receptionist"
          />
        ) : null}
        {filtered ? (
          <button type="button" className="bc-linkbtn" onClick={clear}>
            Clear filters
          </button>
        ) : null}
      </div>
      {problem ? (
        <div className="bc-err" role="alert">
          {problem}
        </div>
      ) : null}
    </div>
  );
}
