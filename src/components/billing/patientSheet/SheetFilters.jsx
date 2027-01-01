import {
  AUDIT_BILL_SORTS,
  AUDIT_PAYMENT_MODES,
  AUDIT_PAYMENT_STATES,
} from "../../../../shared/billingAudit";
import { SHEET_VISIT_TYPES } from "../../../../shared/patientSheet";
import FilterPopover from "../FilterPopover";
import { SelectField } from "../audit/AuditFields";
import { NO_SHEET_FILTERS } from "./sheetState";

export default function SheetFilters({ filters, options, onChange }) {
  const subCategoriesOf = (categories) =>
    (options?.sub_categories ?? []).filter(
      (sub) => !categories.length || categories.includes(sub.parent),
    );
  const set = (key) => (value) => {
    const next = { ...filters, [key]: value };
    if (key === "category") {
      const offered = subCategoriesOf(value).map((sub) => sub.value);
      next.sub_category = filters.sub_category.filter((code) => offered.includes(code));
    }
    onChange(next);
  };
  const active = Object.keys(NO_SHEET_FILTERS).filter(
    (key) => key !== "sort" && filters[key].length,
  ).length;
  const fields = [
    ["consultant", "Doctor", options?.doctors ?? [], "All doctors"],
    ["visit_type", "Visit type", SHEET_VISIT_TYPES, "All visit types"],
    ["category", "Category", options?.categories ?? [], "All categories"],
    ["sub_category", "Sub-category", subCategoriesOf(filters.category), "All sub-categories"],
    [
      "payment",
      "Payment status",
      AUDIT_PAYMENT_STATES.filter((state) => state.value !== "not_applicable"),
      "Any payment status",
    ],
    ["mode", "Payment mode", AUDIT_PAYMENT_MODES, "Any mode"],
    ["sort", "Sort", AUDIT_BILL_SORTS, undefined],
  ];
  return (
    <FilterPopover
      active={active}
      cleared={!active && filters.sort === NO_SHEET_FILTERS.sort}
      onClear={() => onChange(NO_SHEET_FILTERS)}
    >
      {fields.map(([key, label, choices, anyLabel]) => (
        <SelectField
          key={key}
          label={label}
          value={filters[key]}
          onChange={set(key)}
          options={choices}
          anyLabel={anyLabel}
          multiple={key !== "sort"}
        />
      ))}
    </FilterPopover>
  );
}
