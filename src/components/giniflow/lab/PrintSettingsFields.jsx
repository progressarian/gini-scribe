import { useId } from "react";
import { LAB_REPORT_LIMITS } from "../../../../shared/labReportLayout";
import Checkbox from "../../ui/Checkbox";
import Dropdown from "../../ui/Dropdown";
import "./PrintSettingsFields.css";

const { min: MIN_SIZE, max: MAX_SIZE } = LAB_REPORT_LIMITS.FONT_SIZE;
const FONT_SIZES = Array.from({ length: (MAX_SIZE - MIN_SIZE) * 2 + 1 }, (_, step) => {
  const value = MIN_SIZE + step / 2;
  return { value, label: String(value) };
});

const PAGE_BREAKS = [
  { value: false, label: "Tests one after another" },
  { value: true, label: "Each test on a new page" },
];

const DEFAULT_OPTIONS = [
  { key: "letterhead", label: "Letter head" },
  { key: "pageNumbers", label: "Page no." },
  { key: "finalBy", label: "Final by" },
  { key: "printedBy", label: "Printed by" },
  { key: "sectionLines", label: "Line below report" },
  { key: "qr", label: "QR code" },
  { key: "signature", label: "Signature" },
  { key: "signedBy", label: "Signed by name and text" },
];

export const PRINT_WINDOW_OPTIONS = [
  ...DEFAULT_OPTIONS,
  { key: "subcategories", label: "Sub category names" },
  { key: "subcategoryLines", label: "Line below sub category" },
];

export function PrintSelect({ label, ...dropdown }) {
  const id = useId();
  return (
    <div className="psf__row">
      <label htmlFor={id}>{label}</label>
      <Dropdown id={id} ariaLabel={label} {...dropdown} />
    </div>
  );
}

export function PageBreakField({ settings, onChange }) {
  return (
    <PrintSelect
      label="Page break"
      value={settings.newPagePerTest}
      options={PAGE_BREAKS}
      onChange={(newPagePerTest) => onChange({ newPagePerTest })}
    />
  );
}

export default function PrintSettingsFields({
  settings,
  onChange,
  off = {},
  options = DEFAULT_OPTIONS,
}) {
  return (
    <>
      <PrintSelect
        label="Font size"
        value={settings.fontSize}
        options={FONT_SIZES}
        onChange={(fontSize) => onChange({ fontSize })}
      />
      <div className="psf__checks">
        {options.map(({ key, label }) => (
          <label key={key} className={off[key] ? "is-off" : undefined}>
            <Checkbox
              checked={!off[key] && settings[key]}
              disabled={Boolean(off[key])}
              onChange={(on) => onChange({ [key]: on })}
            />
            <span>
              {label}
              {off[key] ? <small> ({off[key]})</small> : null}
            </span>
          </label>
        ))}
      </div>
    </>
  );
}
