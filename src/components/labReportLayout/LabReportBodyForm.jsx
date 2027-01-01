import {
  DEFAULT_LAB_ACCENT_COLOR,
  DEFAULT_LAB_RESULT_COLOR,
  LAB_REPORT_LIMITS,
  LAB_REQUIRED_PATIENT_FIELD,
  labPatientField,
} from "../../../shared/labReportLayout.js";
import RxColorField from "../rxLayout/RxColorField.jsx";
import RxField from "../rxLayout/RxField.jsx";
import SortableList from "../rxLayout/SortableList.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch.jsx";
import LabReportNumbers from "./LabReportNumbers.jsx";
import LabReportSelect from "./LabReportSelect.jsx";
import LabReportToggles from "./LabReportToggles.jsx";

const LIMITS = LAB_REPORT_LIMITS.results;
const { min: MIN_SIZE, max: MAX_SIZE } = LAB_REPORT_LIMITS.FONT_SIZE;
const SIZES = Array.from({ length: (MAX_SIZE - MIN_SIZE) * 2 + 1 }, (_, i) => {
  const value = MIN_SIZE + i / 2;
  return { value, label: `${value} pt` };
});

const COLUMN_LABELS = [
  { key: "testLabel", label: "Test column heading" },
  { key: "resultLabel", label: "Result column heading" },
  { key: "unitLabel", label: "Unit column heading" },
  { key: "rangeLabel", label: "Range column heading" },
];

const FONTS = [
  { value: "roboto", label: "Roboto" },
  { value: "helvetica", label: "Helvetica" },
];

const BORDERS = [
  { value: "lines", label: "Line above and below" },
  { value: "above", label: "Line above" },
  { value: "below", label: "Line below" },
  { value: "box", label: "Box" },
  { value: "none", label: "No border" },
];

const PATIENT_MARGINS = [
  { key: "marginTop", label: "Space above (inches)" },
  { key: "marginBottom", label: "Space below (inches)" },
];

const TABLE_SPACING = [
  { key: "nameTop", label: "Space above test name" },
  { key: "nameBottom", label: "Space below test name" },
  { key: "rowTop", label: "Space above parameter" },
  { key: "rowBottom", label: "Space below parameter" },
  { key: "rowLeft", label: "Parameter left indent" },
];

const RESULT_COLORS = [
  { key: "highColor", label: "High value colour" },
  { key: "lowColor", label: "Low value colour" },
];

const labelOf = (field) => labPatientField(field.key).label;

export default function LabReportBodyForm({
  patientBlock,
  onPatientBlock,
  patientFields,
  results,
  onPatientFields,
  onResults,
}) {
  const setShown = (key, show) =>
    onPatientFields(patientFields.map((field) => (field.key === key ? { key, show } : field)));

  return (
    <>
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Patient details</legend>
        <InfoTip label="patient details">
          Drag into the order to print. The first half fills the left column, the rest the right.
          The patient&apos;s name always prints.
        </InfoTip>
        <SortableList
          items={patientFields}
          idOf={(field) => field.key}
          labelOf={labelOf}
          onChange={onPatientFields}
          renderItem={(field) => (
            <ToggleSwitch
              label={labelOf(field)}
              checked={field.show}
              disabled={field.key === LAB_REQUIRED_PATIENT_FIELD}
              onChange={(show) => setShown(field.key, show)}
            />
          )}
        />
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Patient details style</legend>
        <InfoTip label="patient details style">
          When the details are not on every page, later pages still print the name and UHID. The
          barcode is the case number.
        </InfoTip>
        <LabReportSelect
          label="Border"
          value={patientBlock.border}
          options={BORDERS}
          onChange={(border) => onPatientBlock({ border })}
        />
        <LabReportToggles
          values={patientBlock}
          onChange={onPatientBlock}
          options={[
            { key: "showOnEveryPage", label: "Patient details on every page" },
            { key: "showBarcode", label: "Barcode" },
            { key: "showTime", label: "Time with dates" },
          ]}
        />
        <LabReportNumbers
          fields={PATIENT_MARGINS}
          values={patientBlock}
          limits={LAB_REPORT_LIMITS.patientBlock}
          step={0.05}
          onChange={onPatientBlock}
        />
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Results table</legend>
        <RxField
          label="Report title"
          value={results.title}
          maxLength={LIMITS.title}
          placeholder="Laboratory Report"
          onChange={(title) => onResults({ title })}
        />
        <div className="rxf__pair">
          {COLUMN_LABELS.map(({ key, label }) => (
            <RxField
              key={key}
              label={label}
              value={results[key]}
              maxLength={LIMITS[key]}
              onChange={(value) => onResults({ [key]: value })}
            />
          ))}
        </div>
        <div className="rxf__pair">
          <LabReportSelect
            label="Text size"
            value={results.fontSize}
            options={SIZES}
            onChange={(fontSize) => onResults({ fontSize })}
          />
          <LabReportSelect
            label="Font"
            value={results.fontFamily}
            options={FONTS}
            onChange={(fontFamily) => onResults({ fontFamily })}
          />
        </div>
        <LabReportToggles
          values={results}
          onChange={onResults}
          options={[
            { key: "showUnit", label: "Unit" },
            { key: "showRange", label: "Reference range" },
            { key: "highlightAbnormal", label: "Mark high and low values" },
            { key: "boldAbnormalName", label: "Bold parameter name on high and low" },
            { key: "centerName", label: "Test name in the centre" },
            { key: "lineBelowReport", label: "Line below each test" },
            { key: "showSubcategories", label: "Sub category names" },
            {
              key: "lineBelowSubcategory",
              label: "Line below each sub category",
              disabled: !results.showSubcategories,
            },
            { key: "newPagePerPanel", label: "Start each test on a new page" },
          ]}
        />
        <RxColorField
          label="Line colour"
          value={results.accentColor}
          defaultColor={DEFAULT_LAB_ACCENT_COLOR}
          resetLabel="Reset to black"
          darkTextNote={null}
          onChange={(accentColor) => onResults({ accentColor })}
        />
        {RESULT_COLORS.map(({ key, label }) => (
          <RxColorField
            key={key}
            label={label}
            value={results[key]}
            defaultColor={DEFAULT_LAB_RESULT_COLOR}
            resetLabel="Reset to black"
            darkTextNote={null}
            onChange={(color) => onResults({ [key]: color })}
          />
        ))}
        <RxField
          label="Watermark text"
          value={results.watermark}
          maxLength={LIMITS.watermark}
          placeholder="Leave blank for no watermark"
          onChange={(watermark) => onResults({ watermark })}
        />
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Table spacing</legend>
        <InfoTip label="table spacing">Extra space in points, added to the normal spacing.</InfoTip>
        <LabReportNumbers
          fields={TABLE_SPACING}
          values={results}
          limits={LIMITS}
          step={1}
          onChange={onResults}
        />
      </fieldset>
    </>
  );
}
