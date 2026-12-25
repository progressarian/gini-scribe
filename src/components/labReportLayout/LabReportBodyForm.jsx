import {
  DEFAULT_LAB_ACCENT_COLOR,
  LAB_REPORT_LIMITS,
  LAB_REQUIRED_PATIENT_FIELD,
  labPatientField,
} from "../../../shared/labReportLayout.js";
import RxColorField from "../rxLayout/RxColorField.jsx";
import RxField from "../rxLayout/RxField.jsx";
import SortableList from "../rxLayout/SortableList.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch.jsx";
import LabReportToggles from "./LabReportToggles.jsx";

const LIMITS = LAB_REPORT_LIMITS.results;
const { min: MIN_SIZE, max: MAX_SIZE } = LAB_REPORT_LIMITS.FONT_SIZE;
const SIZES = Array.from({ length: (MAX_SIZE - MIN_SIZE) * 2 + 1 }, (_, i) => MIN_SIZE + i / 2);

const COLUMN_LABELS = [
  { key: "testLabel", label: "Test column heading" },
  { key: "resultLabel", label: "Result column heading" },
  { key: "unitLabel", label: "Unit column heading" },
  { key: "rangeLabel", label: "Range column heading" },
];

const labelOf = (field) => labPatientField(field.key).label;

export default function LabReportBodyForm({ patientFields, results, onPatientFields, onResults }) {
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
        <label className="rxf__field">
          <span className="rxf__label">Text size</span>
          <select
            className="rxf__input"
            value={results.fontSize}
            onChange={(e) => onResults({ fontSize: Number(e.target.value) })}
          >
            {SIZES.map((size) => (
              <option key={size} value={size}>
                {size} pt
              </option>
            ))}
          </select>
        </label>
        <LabReportToggles
          values={results}
          onChange={onResults}
          options={[
            { key: "showUnit", label: "Unit" },
            { key: "showRange", label: "Reference range" },
            { key: "highlightAbnormal", label: "Mark high and low values" },
            { key: "newPagePerPanel", label: "Start each test on a new page" },
          ]}
        />
        <RxColorField
          label="Line colour"
          value={results.accentColor}
          defaultColor={DEFAULT_LAB_ACCENT_COLOR}
          resetLabel="Reset to gold"
          darkTextNote={null}
          onChange={(accentColor) => onResults({ accentColor })}
        />
      </fieldset>
    </>
  );
}
