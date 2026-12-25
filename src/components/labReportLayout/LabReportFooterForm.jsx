import { DEFAULT_LAB_BAND_COLOR, LAB_REPORT_LIMITS } from "../../../shared/labReportLayout.js";
import { LAB_REPORT_PREVIEW_KEY, labReportImagePath } from "../../queries/hooks/useLabReportLayout";
import RxColorField from "../rxLayout/RxColorField.jsx";
import RxField from "../rxLayout/RxField.jsx";
import RxLogoField from "../rxLayout/RxLogoField.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch.jsx";
import LabReportToggles from "./LabReportToggles.jsx";

const { signatory: PERSON, qr: QR, footer: FOOTER, QR_SIZE_MM } = LAB_REPORT_LIMITS;

function SignatoryFields({ person, index, onChange }) {
  const number = index + 1;
  const field = (key) => ({
    value: person[key],
    maxLength: PERSON[key],
    onChange: (value) => onChange({ [key]: value }),
  });
  return (
    <>
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Signature {number}</legend>
        <RxField label="Name" placeholder="e.g. Dr. A. Sharma" {...field("name")} />
        <div className="rxf__pair">
          <RxField
            label="Qualification"
            placeholder="e.g. MD (Pathology)"
            {...field("qualification")}
          />
          <RxField label="Registration number" {...field("registration")} />
        </div>
      </fieldset>
      <RxLogoField
        background="#fff"
        title={`Signature ${number} image`}
        name={`lab-report-signature-${number}`}
        path={labReportImagePath(`signature-${number}`)}
        previewKey={LAB_REPORT_PREVIEW_KEY}
        hint="Printed above the name, only on verified reports. It needs a name, qualification or registration number to print."
      />
    </>
  );
}

export function LabReportSignatureForm({ show, signatories, onShow, onSignatories }) {
  return (
    <>
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Signature area</legend>
        <InfoTip label="the signature area">
          Prints at the end of verified reports. Provisional prints never carry a signature.
        </InfoTip>
        <div className="rxf__field">
          <ToggleSwitch label="Print signatures" checked={show} onChange={onShow} />
        </div>
      </fieldset>
      {show &&
        signatories.map((person, index) => (
          <SignatoryFields
            key={index}
            person={person}
            index={index}
            onChange={(patch) =>
              onSignatories(signatories.map((p, i) => (i === index ? { ...p, ...patch } : p)))
            }
          />
        ))}
    </>
  );
}

export function LabReportQrForm({ qr, onChange }) {
  return (
    <fieldset className="rxf__group">
      <legend className="rxf__legend">Report QR</legend>
      <InfoTip label="the report QR">
        Scanning opens the report in My Gini, or on the website with a button to get the app. It
        prints on verified reports and does not expire. The lab can stop it if a paper is lost.
      </InfoTip>
      <div className="rxf__field">
        <ToggleSwitch
          label="Print the QR"
          checked={qr.show}
          onChange={(show) => onChange({ show })}
        />
      </div>
      {qr.show && (
        <>
          <div className="rxf__pair">
            <label className="rxf__field">
              <span className="rxf__label">Position</span>
              <select
                className="rxf__input"
                value={qr.position}
                onChange={(e) => onChange({ position: e.target.value })}
              >
                <option value="end">End of the report</option>
                <option value="header">Header, on every page</option>
              </select>
            </label>
            <label className="rxf__field">
              <span className="rxf__label">Size: {qr.sizeMm} mm</span>
              <input
                type="range"
                className="lrl__range"
                min={QR_SIZE_MM.min}
                max={QR_SIZE_MM.max}
                value={qr.sizeMm}
                onChange={(e) => onChange({ sizeMm: Number(e.target.value) })}
              />
            </label>
          </div>
          {qr.position === "end" && (
            <RxField
              label="Text beside the QR"
              value={qr.caption}
              maxLength={QR.caption}
              onChange={(caption) => onChange({ caption })}
            />
          )}
        </>
      )}
    </fieldset>
  );
}

const FOOTER_FIELDS = [
  { key: "endText", label: "End of report text" },
  {
    key: "note",
    label: "Footer note",
    multiline: true,
    rows: 2,
    placeholder: "e.g. Please correlate clinically.",
  },
  { key: "appLine", label: "App line", placeholder: "e.g. Track your reports on My Gini" },
  {
    key: "storeLine",
    label: "Store line",
    placeholder: "e.g. Free on Google Play and the App Store",
  },
];

export function LabReportFooterForm({ footer, onChange }) {
  return (
    <fieldset className="rxf__group">
      <legend className="rxf__legend">Footer text</legend>
      <InfoTip label="blank footer lines">Leave a line blank to drop it.</InfoTip>
      {FOOTER_FIELDS.map(({ key, ...input }) => (
        <RxField
          key={key}
          {...input}
          value={footer[key]}
          maxLength={FOOTER[key]}
          onChange={(value) => onChange({ [key]: value })}
        />
      ))}
      <LabReportToggles
        values={footer}
        onChange={onChange}
        options={[{ key: "showPageNumbers", label: "Page numbers" }]}
      />
      <RxColorField
        label="Footer background colour"
        value={footer.color}
        defaultColor={DEFAULT_LAB_BAND_COLOR}
        resetLabel="Reset to white"
        darkTextNote={null}
        onChange={(color) => onChange({ color })}
      />
    </fieldset>
  );
}
