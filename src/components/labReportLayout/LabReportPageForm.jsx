import { LAB_REPORT_LIMITS } from "../../../shared/labReportLayout.js";
import InfoTip from "../ui/InfoTip.jsx";
import LabReportNumbers from "./LabReportNumbers.jsx";
import LabReportToggles from "./LabReportToggles.jsx";

const SIDES = [
  { key: "left", label: "Left (inches)" },
  { key: "right", label: "Right (inches)" },
  { key: "top", label: "Top (inches)" },
  { key: "bottom", label: "Bottom (inches)" },
];

const PAPERS = [
  { key: "withLetterhead", title: "Margins with letter head" },
  { key: "withoutLetterhead", title: "Margins without letter head" },
];

export default function LabReportPageForm({ margins, onChange }) {
  return (
    <>
      {PAPERS.map(({ key, title }) => (
        <fieldset key={key} className="rxf__group">
          <legend className="rxf__legend">{title}</legend>
          <LabReportNumbers
            fields={SIDES}
            values={margins[key]}
            limits={LAB_REPORT_LIMITS.margins}
            step={0.05}
            onChange={(patch) => onChange({ [key]: { ...margins[key], ...patch } })}
          />
        </fieldset>
      ))}
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Printing without letter head</legend>
        <InfoTip label="printing without letter head">
          Letter head is switched off in the print window. Keep the space blank when the paper
          already has the hospital header on it.
        </InfoTip>
        <LabReportToggles
          values={margins}
          onChange={onChange}
          options={[{ key: "keepHeaderSpace", label: "Keep the header space blank" }]}
        />
      </fieldset>
    </>
  );
}
