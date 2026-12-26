import { DEFAULT_LAB_BAND_COLOR, LAB_REPORT_LIMITS } from "../../../shared/labReportLayout.js";
import { LAB_REPORT_PREVIEW_KEY, labReportImagePath } from "../../queries/hooks/useLabReportLayout";
import RxColorField from "../rxLayout/RxColorField.jsx";
import RxField from "../rxLayout/RxField.jsx";
import RxLogoField from "../rxLayout/RxLogoField.jsx";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch.jsx";
import LabReportSelect from "./LabReportSelect.jsx";
import LabReportToggles from "./LabReportToggles.jsx";

const { signatory: PERSON, qr: QR, footer: FOOTER, QR_SIZE_MM } = LAB_REPORT_LIMITS;

const QR_POSITIONS = [
  { value: "footer", label: "Footer, between the signatures, on every page" },
  { value: "header", label: "Header, on every page" },
];

const SIGNATURE_PLACEMENTS = [
  { value: "everyPage", label: "Bottom of every page" },
  { value: "lastPage", label: "Bottom of the last page only" },
];

const QR_SIZES = Array.from({ length: QR_SIZE_MM.max - QR_SIZE_MM.min + 1 }, (_, i) => {
  const value = QR_SIZE_MM.min + i;
  return { value, label: `${value} mm` };
});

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
        canRemoveBackground
        title={`Signature ${number} image`}
        name={`lab-report-signature-${number}`}
        path={labReportImagePath(`signature-${number}`)}
        previewKey={LAB_REPORT_PREVIEW_KEY}
        hint="Printed above the name, only on verified reports. It needs a name, qualification or registration number to print."
      />
    </>
  );
}

function QrFields({ qr, onChange }) {
  return (
    <fieldset className="rxf__group">
      <legend className="rxf__legend">Report QR</legend>
      <InfoTip label="the report QR">
        Scanning opens the report in My Gini, or on the website with a button to get the app. It
        prints on verified reports and does not expire. The lab can stop it if a paper is lost.
        Below about 15 mm some phones may not read it.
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
            <LabReportSelect
              label="Position"
              value={qr.position}
              options={QR_POSITIONS}
              onChange={(position) => onChange({ position })}
            />
            <LabReportSelect
              label="Size"
              value={qr.sizeMm}
              options={QR_SIZES}
              onChange={(sizeMm) => onChange({ sizeMm })}
            />
          </div>
          {qr.position !== "header" && (
            <RxField
              label="Text below the QR"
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

export function LabReportEndForm({
  qr,
  onQr,
  showSignatures,
  onShowSignatures,
  signaturePlacement,
  onSignaturePlacement,
  signatories,
  onSignatories,
}) {
  const signature = (index) =>
    showSignatures && (
      <SignatoryFields
        person={signatories[index]}
        index={index}
        onChange={(patch) =>
          onSignatories(signatories.map((p, i) => (i === index ? { ...p, ...patch } : p)))
        }
      />
    );
  return (
    <>
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Signature area</legend>
        <InfoTip label="the signature area">
          Prints on verified reports: signature 1 on the left and signature 2 on the right. With no
          names filled in, the person who approved the report is printed. Provisional prints never
          carry a signature.
        </InfoTip>
        <div className="rxf__field">
          <ToggleSwitch
            label="Print signatures"
            checked={showSignatures}
            onChange={onShowSignatures}
          />
        </div>
        {showSignatures && (
          <LabReportSelect
            label="Where signatures print"
            value={signaturePlacement}
            options={SIGNATURE_PLACEMENTS}
            onChange={onSignaturePlacement}
          />
        )}
      </fieldset>
      {signature(0)}
      <QrFields qr={qr} onChange={onQr} />
      {signature(1)}
    </>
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
        options={[
          { key: "showPageNumbers", label: "Page numbers" },
          { key: "showLine", label: "Line above the footer" },
        ]}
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
