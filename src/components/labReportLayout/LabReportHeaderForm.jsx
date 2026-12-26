import { DEFAULT_LAB_BAND_COLOR, LAB_REPORT_LIMITS } from "../../../shared/labReportLayout.js";
import { LAB_REPORT_PREVIEW_KEY, labReportImagePath } from "../../queries/hooks/useLabReportLayout";
import RxColorField from "../rxLayout/RxColorField.jsx";
import RxField from "../rxLayout/RxField.jsx";
import RxLogoField from "../rxLayout/RxLogoField.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import LabReportNumbers from "./LabReportNumbers.jsx";
import LabReportToggles from "./LabReportToggles.jsx";

const LIMITS = LAB_REPORT_LIMITS.header;
const KEEP_ONE = "The logo or the hospital name must stay on";

const CONTACT_FIELDS = [
  { key: "phone", label: "Phone", type: "tel" },
  { key: "email", label: "Email", type: "email", placeholder: "e.g. lab@hospital.com" },
  { key: "website", label: "Website", placeholder: "e.g. www.hospital.com" },
  {
    key: "registration",
    label: "Registration line",
    placeholder: "e.g. Clinical Establishment Reg. No. …",
  },
];

const LOGO_SIZE = [
  { key: "logoHeight", label: "Logo height" },
  { key: "logoWidth", label: "Logo width" },
];

export default function LabReportHeaderForm({ header, saved, onChange }) {
  const field = (key) => ({
    value: header[key],
    maxLength: LIMITS[key],
    onChange: (value) => onChange({ [key]: value }),
  });
  return (
    <>
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Lab details</legend>
        <InfoTip label="lab details">
          Used only on lab reports. The name, address and phone keep their current value if left
          blank; other blank lines are dropped.
        </InfoTip>
        <RxField label="Hospital or lab name" placeholder={saved.name} {...field("name")} />
        <RxField label="Tagline" placeholder="e.g. Clinical laboratory" {...field("tagline")} />
        <RxField
          label="Address"
          multiline
          rows={3}
          placeholder={saved.address}
          {...field("address")}
        />
        <div className="rxf__pair">
          {CONTACT_FIELDS.map(({ key, placeholder, ...input }) => (
            <RxField key={key} placeholder={placeholder || saved[key]} {...input} {...field(key)} />
          ))}
        </div>
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Header colour</legend>
        <RxColorField
          label="Header background colour"
          value={header.color}
          defaultColor={DEFAULT_LAB_BAND_COLOR}
          resetLabel="Reset to white"
          darkTextNote={null}
          onChange={(color) => onChange({ color })}
        />
      </fieldset>

      <RxLogoField
        background={header.color}
        title="Lab logo"
        name="lab-report-logo"
        path={labReportImagePath("logo")}
        previewKey={LAB_REPORT_PREVIEW_KEY}
        hint="Printed on the left of the header."
      />
      <RxLogoField
        background={header.color}
        title="Accreditation logo"
        name="lab-report-accreditation"
        path={labReportImagePath("accreditation")}
        previewKey={LAB_REPORT_PREVIEW_KEY}
        hint="Printed on the right of the header, for a mark such as NABL or NABH."
      />

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Show in the header</legend>
        <LabReportToggles
          values={header}
          onChange={onChange}
          options={[
            { key: "showLogo", label: "Lab logo", disabled: !header.showName, hint: KEEP_ONE },
            { key: "showName", label: "Name", disabled: !header.showLogo, hint: KEEP_ONE },
            { key: "showAccreditation", label: "Accreditation logo" },
          ]}
        />
        <LabReportNumbers
          fields={LOGO_SIZE}
          values={header}
          limits={LIMITS}
          step={1}
          onChange={onChange}
        />
      </fieldset>
    </>
  );
}
