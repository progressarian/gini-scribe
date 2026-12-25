import {
  AUDIT_BILL_KINDS,
  AUDIT_BILL_SORTS,
  AUDIT_CLAIM_STATUSES,
  AUDIT_DOCUMENTS,
  AUDIT_ITEM_KINDS,
  AUDIT_ITEM_SORTS,
  AUDIT_LINE_SOURCES,
  AUDIT_PAYMENT_MODES,
  AUDIT_PAYMENT_STATES,
  AUDIT_SEARCH_MAX,
} from "../../../../shared/billingAudit";
import FilterPopover from "../FilterPopover";
import { SelectField } from "./AuditFields";
import { FILTERS_OF } from "./auditState";

export default function AuditMoreFilters({ view, filters, options, onChange }) {
  const set = (key) => (value) => {
    const next = { ...filters, [key]: value };
    if (key === "category") next.sub_category = "";
    if (key === "group" && "subgroup" in next) next.subgroup = "";
    onChange(next);
  };
  const subs = (options?.sub_categories ?? []).filter(
    (s) => !filters.category || s.parent === filters.category,
  );
  const subgroups = (options?.subgroups ?? []).filter(
    (s) => !filters.group || s.parent === filters.group,
  );
  const blank = FILTERS_OF[view];
  const active = Object.keys(blank).filter(
    (key) => key !== "sort" && key !== "status" && filters[key] !== blank[key],
  ).length;
  const cleared = !active && filters.sort === blank.sort;
  const money = (key, label) => (
    <div className="fset__field brep-field">
      <label htmlFor={`audit-${view}-${key}`}>{label}</label>
      <input
        id={`audit-${view}-${key}`}
        type="number"
        min="0"
        step="0.01"
        inputMode="decimal"
        className="jb-assign"
        value={filters[key]}
        onChange={(e) => set(key)(e.target.value)}
      />
    </div>
  );
  const text = (key, label, placeholder) => (
    <div className="fset__field brep-field">
      <label htmlFor={`audit-${view}-${key}`}>{label}</label>
      <input
        id={`audit-${view}-${key}`}
        type="search"
        className="jb-assign"
        value={filters[key]}
        maxLength={key === "payer" ? 120 : AUDIT_SEARCH_MAX}
        placeholder={placeholder}
        onChange={(e) => set(key)(e.target.value)}
      />
    </div>
  );
  return (
    <FilterPopover
      active={active}
      cleared={cleared}
      onClear={() => onChange({ ...blank, status: filters.status })}
    >
      {view === "items" && text("item", "Item", "Item name or code")}
      <SelectField
        label={view === "bills" ? "Bill type" : "Item type"}
        value={filters.kind}
        onChange={set("kind")}
        options={view === "bills" ? AUDIT_BILL_KINDS : AUDIT_ITEM_KINDS}
        anyLabel="All types"
      />
      <SelectField
        label="Department"
        value={filters.group}
        onChange={set("group")}
        options={options?.groups ?? []}
        anyLabel="All departments"
      />
      {view === "items" && (
        <SelectField
          label="Sub-department"
          value={filters.subgroup}
          onChange={set("subgroup")}
          options={subgroups}
          anyLabel="All sub-departments"
        />
      )}
      <SelectField
        label="Document"
        value={filters.document}
        onChange={set("document")}
        options={AUDIT_DOCUMENTS}
        anyLabel="Invoices and credit notes"
      />
      {view === "bills" && (
        <SelectField
          label="Payment status"
          value={filters.payment}
          onChange={set("payment")}
          options={AUDIT_PAYMENT_STATES}
          anyLabel="Any payment status"
        />
      )}
      <SelectField
        label="Doctor"
        value={view === "bills" ? filters.consultant : filters.doctor}
        onChange={set(view === "bills" ? "consultant" : "doctor")}
        options={options?.doctors ?? []}
        anyLabel="All doctors"
      />
      <SelectField
        label="Category"
        value={filters.category}
        onChange={set("category")}
        options={options?.categories ?? []}
        anyLabel="All categories"
      />
      <SelectField
        label="Sub-category"
        value={filters.sub_category}
        onChange={set("sub_category")}
        options={subs}
        anyLabel="All sub-categories"
      />
      {view === "items" && (
        <SelectField
          label="Item source"
          value={filters.source}
          onChange={set("source")}
          options={AUDIT_LINE_SOURCES}
          anyLabel="All sources"
        />
      )}
      {view === "bills" && (
        <>
          <SelectField
            label="Payment mode"
            value={filters.mode}
            onChange={set("mode")}
            options={AUDIT_PAYMENT_MODES}
            anyLabel="Any mode"
          />
          <SelectField
            label="Claim status"
            value={filters.claim}
            onChange={set("claim")}
            options={AUDIT_CLAIM_STATUSES}
            anyLabel="Any claim status"
          />
          {text("payer", "Payer", "Payer name")}
          <SelectField
            label="Created by"
            value={filters.created_by}
            onChange={set("created_by")}
            options={options?.staff ?? []}
            anyLabel="Anyone"
          />
          <SelectField
            label="Finalised by"
            value={filters.finalised_by}
            onChange={set("finalised_by")}
            options={options?.staff ?? []}
            anyLabel="Anyone"
          />
        </>
      )}
      {money("min", view === "bills" ? "Payable at least (₹)" : "Amount at least (₹)")}
      {money("max", view === "bills" ? "Payable at most (₹)" : "Amount at most (₹)")}
      <SelectField
        label="Sort"
        value={filters.sort}
        onChange={set("sort")}
        options={view === "bills" ? AUDIT_BILL_SORTS : AUDIT_ITEM_SORTS}
      />
    </FilterPopover>
  );
}
