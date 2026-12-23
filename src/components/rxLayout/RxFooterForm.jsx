import { RX_FOOTER_LIMITS, RX_HEADER_LIMITS } from "../../../shared/rxLetterhead.js";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch.jsx";
import RxColorField from "./RxColorField.jsx";
import RxField from "./RxField.jsx";
import SortableList from "./SortableList.jsx";

const MAX_LINES = 4;
const lineLabel = (_line, index) => `service line ${index + 1}`;

export default function RxFooterForm({
  hospital,
  savedHospital,
  header,
  serviceLines,
  appLine,
  storeLine,
  footer,
  onChange,
  onFooter,
  onHospital,
  onHeader,
}) {
  const setLine = (id, text) =>
    onChange({ serviceLines: serviceLines.map((l) => (l.id === id ? { ...l, text } : l)) });

  return (
    <>
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Footer colour</legend>
        <RxColorField
          label="Footer background colour"
          value={footer.color}
          onChange={(color) => onFooter({ color })}
        />
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Doctor and next visit</legend>
        <InfoTip label="what always prints here">
          The doctor&apos;s name and registration number always print here, from their entry in
          Doctors.
        </InfoTip>
        <div className="rxf__field">
          <ToggleSwitch
            label="Next visit date"
            checked={footer.showNextVisit}
            onChange={(showNextVisit) => onFooter({ showNextVisit })}
          />
        </div>
        <RxField
          label="Footer note"
          multiline
          rows={2}
          value={footer.note}
          maxLength={RX_FOOTER_LIMITS.note}
          placeholder="e.g. In an emergency, call the hospital number below."
          onChange={(note) => onFooter({ note })}
        />
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Clinic services</legend>
        <InfoTip label="clinic service lines">
          Up to {MAX_LINES} lines. Drag them into the order to print.
        </InfoTip>
        {serviceLines.length > 0 && (
          <SortableList
            items={serviceLines}
            idOf={(line) => line.id}
            labelOf={lineLabel}
            onChange={(next) => onChange({ serviceLines: next })}
            renderItem={(line, index) => (
              <>
                <input
                  className="rxf__input rxf__input--row"
                  aria-label={`Service line ${index + 1}`}
                  value={line.text}
                  maxLength={120}
                  placeholder="e.g. Online consultation available"
                  onChange={(e) => setLine(line.id, e.target.value)}
                />
                <button
                  type="button"
                  className="rxf__remove"
                  aria-label={`Remove service line ${index + 1}`}
                  onClick={() =>
                    onChange({ serviceLines: serviceLines.filter((l) => l.id !== line.id) })
                  }
                >
                  Remove
                </button>
              </>
            )}
          />
        )}
        {serviceLines.length < MAX_LINES && (
          <button
            type="button"
            className="rxf__add"
            onClick={() =>
              onChange({
                serviceLines: [
                  ...serviceLines,
                  { id: Math.max(0, ...serviceLines.map((l) => l.id)) + 1, text: "" },
                ],
              })
            }
          >
            + Add a line
          </button>
        )}
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Patient app</legend>
        <InfoTip label="blank app lines">Leave a line blank to drop it.</InfoTip>
        <RxField
          label="App line"
          value={appLine}
          maxLength={120}
          placeholder="e.g. Track this prescription on My Gini"
          onChange={(value) => onChange({ appLine: value })}
        />
        <RxField
          label="Store line"
          value={storeLine}
          maxLength={120}
          placeholder="e.g. Free on Google Play and the App Store"
          onChange={(value) => onChange({ storeLine: value })}
        />
        <div className="rxf__field">
          <ToggleSwitch
            label="Logo beside the app line"
            checked={footer.showAppLogo}
            onChange={(showAppLogo) => onFooter({ showAppLogo })}
          />
        </div>
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Hospital address and contact</legend>
        <InfoTip label="the contact block">
          Printed at the very bottom, also on referral letters, medical certificates and medicine
          cards. Address and phone keep their current value if left blank; the other lines are
          dropped.
        </InfoTip>
        <RxField
          label="Address"
          value={hospital.address}
          maxLength={200}
          placeholder={savedHospital?.address}
          onChange={(address) => onHospital({ address })}
        />
        <div className="rxf__pair">
          <RxField
            label="Phone"
            type="tel"
            value={hospital.phone}
            maxLength={120}
            placeholder={savedHospital?.phone}
            onChange={(phone) => onHospital({ phone })}
          />
          <RxField
            label="Email"
            type="email"
            value={header.email}
            maxLength={RX_HEADER_LIMITS.email}
            placeholder="e.g. care@hospital.com"
            onChange={(email) => onHeader({ email })}
          />
          <RxField
            label="Website"
            value={header.website}
            maxLength={RX_HEADER_LIMITS.website}
            placeholder="e.g. www.hospital.com"
            onChange={(website) => onHeader({ website })}
          />
          <RxField
            label="Registration line"
            value={header.registration}
            maxLength={RX_HEADER_LIMITS.registration}
            placeholder="e.g. Clinical Establishment Reg. No. …"
            onChange={(registration) => onHeader({ registration })}
          />
        </div>
      </fieldset>
    </>
  );
}
