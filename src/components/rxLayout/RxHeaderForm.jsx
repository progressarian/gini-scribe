import { RX_HEADER_LIMITS } from "../../../shared/rxLetterhead.js";
import InfoTip from "../ui/InfoTip.jsx";
import ToggleSwitch from "../ui/ToggleSwitch.jsx";
import RxColorField from "./RxColorField.jsx";
import RxField from "./RxField.jsx";
import RxLogoField from "./RxLogoField.jsx";

export default function RxHeaderForm({ hospital, savedHospital, header, onHospital, onHeader }) {
  return (
    <>
      <fieldset className="rxf__group">
        <legend className="rxf__legend">Hospital details</legend>
        <InfoTip label="hospital details">
          Also printed on referral letters, medical certificates and medicine cards. The name keeps
          its current value if left blank; a blank tagline is dropped.
        </InfoTip>
        <RxField
          label="Hospital name"
          value={hospital.name}
          maxLength={120}
          placeholder={savedHospital?.name}
          onChange={(name) => onHospital({ name })}
        />
        <RxField
          label="Tagline"
          value={header.tagline}
          maxLength={RX_HEADER_LIMITS.tagline}
          placeholder="e.g. Diabetes and endocrine care"
          onChange={(tagline) => onHeader({ tagline })}
        />
      </fieldset>

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Header colour</legend>
        <RxColorField
          label="Header background colour"
          value={header.color}
          onChange={(color) => onHeader({ color })}
        />
      </fieldset>

      <RxLogoField
        background={header.color}
        title="Hospital logo"
        name="prescription-logo"
        hint="Printed on the left above the hospital name, and beside the app line in the footer."
      />

      <RxLogoField
        background={header.color}
        title="Middle logo"
        name="prescription-accreditation-logo"
        hint="Printed in the middle of the header, for an accreditation mark such as NABH."
      />

      <fieldset className="rxf__group">
        <legend className="rxf__legend">Show in the header</legend>
        <InfoTip label="what always prints in the header">
          The doctor&apos;s name always prints. It comes from the appointment, and the qualification
          from their entry in Doctors. Keep the logo or the hospital name on.
        </InfoTip>
        <div className="rxf__field">
          <div className="rxf__toggles">
            <ToggleSwitch
              label="Hospital logo"
              checked={header.showLogo}
              disabled={!header.showName}
              hint="The logo or the hospital name must stay on"
              onChange={(showLogo) => onHeader({ showLogo })}
            />
            <ToggleSwitch
              label="Hospital name"
              checked={header.showName}
              disabled={!header.showLogo}
              hint="The logo or the hospital name must stay on"
              onChange={(showName) => onHeader({ showName })}
            />
            <ToggleSwitch
              label="Middle logo"
              checked={header.showAccreditation}
              onChange={(showAccreditation) => onHeader({ showAccreditation })}
            />
            <ToggleSwitch
              label="Doctor's qualification"
              checked={header.showCredentials}
              onChange={(showCredentials) => onHeader({ showCredentials })}
            />
          </div>
        </div>
      </fieldset>
    </>
  );
}
