import { useId, useState } from "react";
import api from "../../services/api.js";
import { PATIENT_CATEGORIES, categoryMeta } from "../../../shared/patientCategories.js";
import {
  GOVT_ID_TYPES,
  aadhaarDigits,
  formatAadhaar,
  identityEditProblems,
  identityProblems,
  schemeNeedsCard,
} from "../../../shared/patientIdentity.js";
import { consentProblems } from "../../../shared/privacyConsent.js";
import CaptureSlot from "./CaptureSlot.jsx";
import ConsentFields from "./ConsentFields.jsx";
import Dropdown from "../ui/Dropdown.jsx";

export const EMPTY_IDENTITY = {
  scheme_code: "",
  scheme_ref: "",
  aadhaar: "",
  govt_id_type: "",
  govt_id: "",
  use_other_id: false,
  consents: {},
};

export const EMPTY_FILES = { id_proof: null, scheme_card: null };

const requiresCard = (code) => {
  const meta = categoryMeta(code);
  return schemeNeedsCard(code, meta?.parent, meta?.requiresRef);
};

const categoryUnchanged = (identity, onFile) =>
  Boolean(onFile) && identity.scheme_code === onFile.scheme_code;

const problemsOf = (identity, onFile) => {
  const options = {
    requiresCard: requiresCard(identity.scheme_code),
    useOtherId: !identity.scheme_code && identity.use_other_id,
  };
  return onFile
    ? identityEditProblems(identity, onFile, options)
    : identityProblems(identity, options);
};

const cardScanNeeded = (identity, onFile) =>
  requiresCard(identity.scheme_code) && !categoryUnchanged(identity, onFile);

export const identityOnFile = (onFile) => ({
  ...EMPTY_IDENTITY,
  scheme_code: onFile.scheme_code,
  govt_id_type: onFile.govt_id_type,
  use_other_id: Boolean(onFile.govt_id && !onFile.aadhaar),
});

export function registrationProblems(
  identity,
  files,
  { withFiles = true, withConsent = withFiles, onFile = null } = {},
) {
  const problems = problemsOf(identity, onFile);
  if (withFiles && cardScanNeeded(identity, onFile) && !files?.scheme_card) {
    problems.scheme_card = "Scan or upload the card.";
  }
  return withConsent ? { ...problems, ...consentProblems(identity.consents) } : problems;
}

export function identityPayload(identity) {
  const general = !identity.scheme_code;
  const otherId = general && identity.use_other_id;
  return {
    scheme_code: identity.scheme_code,
    scheme_ref: requiresCard(identity.scheme_code) ? identity.scheme_ref.trim() : "",
    aadhaar: otherId ? "" : aadhaarDigits(identity.aadhaar),
    govt_id_type: otherId ? identity.govt_id_type : "",
    govt_id: otherId ? identity.govt_id.trim().toUpperCase() : "",
    ...(Object.keys(identity.consents).length ? { consents: identity.consents } : null),
  };
}

export function identityChanges(identity, onFile) {
  const { scheme_code, scheme_ref, aadhaar, govt_id_type, govt_id } = identityPayload(identity);
  return {
    ...(categoryUnchanged(identity, onFile) ? null : { scheme_code, scheme_ref }),
    ...(scheme_ref ? { scheme_ref } : null),
    ...(aadhaar ? { aadhaar } : null),
    ...(govt_id ? { govt_id_type, govt_id } : null),
  };
}

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });

export async function uploadRegistrationFiles(patientId, files) {
  const failed = [];
  let state = null;
  for (const kind of Object.keys(EMPTY_FILES)) {
    const item = files?.[kind];
    if (!item) continue;
    try {
      const { data } = await api.post(`/api/registration-documents/${patientId}/${kind}`, {
        base64: await toBase64(item.blob),
        mediaType: item.mediaType,
        fileName: item.name,
      });
      state = data;
    } catch {
      failed.push(kind);
    }
  }
  return { failed, state };
}

export const FILE_LABELS = { id_proof: "ID proof", scheme_card: "Card scan" };

const categoryOptions = (onFile) => {
  const options = PATIENT_CATEGORIES.map((c) => ({
    value: c.value,
    label: c.value ? `${c.sub ? "\u00a0\u00a0" : ""}${c.label}` : "General",
  }));
  const current = onFile?.scheme_code;
  return !current || categoryMeta(current)
    ? options
    : [...options, { value: current, label: onFile.scheme_label || current }];
};

const keepHint = (saved) =>
  saved
    ? `${saved.last4 ? `Saved, ends in ${saved.last4}` : "Already saved"}. Leave blank to keep it.`
    : null;

const SCAN_SAVED = "A scan is already saved. Add a new one to replace it.";

const GOVT_ID_OPTIONS = GOVT_ID_TYPES.map((t) => ({ value: t, label: t }));

function Field({ id, label, error, hint, children }) {
  return (
    <div className="regid__field">
      <label className="regid__label" htmlFor={id} id={`${id}-label`}>
        {label}
      </label>
      {children}
      {hint && !error && (
        <span className="capslot__hint" id={`${id}-hint`}>
          {hint}
        </span>
      )}
      {error && (
        <span className="regid__err" id={`${id}-err`} role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

export default function RegistrationIdentityFields({
  value,
  onChange,
  errors = {},
  files,
  onFilesChange,
  withFiles = true,
  withConsent = withFiles,
  onFile = null,
}) {
  const uid = useId();
  const [touched, setTouched] = useState({});
  const set = (patch) => onChange({ ...value, ...patch });
  const code = value.scheme_code;
  const meta = categoryMeta(code);
  const cardLabel = categoryMeta(meta?.parent)?.label || meta?.label;
  const cardNeeded = requiresCard(code);
  const general = !code;
  const setFile = (kind, item) => onFilesChange({ ...files, [kind]: item });

  const sameCategory = categoryUnchanged(value, onFile);
  const cardRequired = cardScanNeeded(value, onFile);
  const hints = {
    scheme_ref: sameCategory ? keepHint(onFile.scheme_ref) : null,
    aadhaar: keepHint(onFile?.aadhaar),
    govt_id: value.govt_id_type === onFile?.govt_id_type ? keepHint(onFile?.govt_id) : null,
  };

  const live = problemsOf(value, onFile);
  const shown = (key) => errors[key] || (touched[key] && live[key]) || null;
  const touch = (key) => () => setTouched((t) => ({ ...t, [key]: true }));
  const inputProps = (key) => {
    const id = `${uid}-${key}`;
    const error = shown(key);
    return {
      id,
      onBlur: touch(key),
      "aria-invalid": error ? "true" : undefined,
      "aria-describedby": error ? `${id}-err` : hints[key] ? `${id}-hint` : undefined,
      "aria-required": hints[key] ? undefined : "true",
    };
  };

  return (
    <div className="regid">
      <div className="regid__grid">
        <Field id={`${uid}-scheme_code`} label="Patient category *" error={shown("scheme_code")}>
          <Dropdown
            className="regid__dropdown"
            value={code}
            options={categoryOptions(onFile)}
            onChange={(next) => {
              set({ scheme_code: next, scheme_ref: "" });
              setTouched({});
            }}
            id={`${uid}-scheme_code`}
            aria-invalid={shown("scheme_code") ? true : undefined}
            aria-describedby={shown("scheme_code") ? `${uid}-scheme_code-err` : undefined}
          />
        </Field>

        {cardNeeded && (
          <Field
            id={`${uid}-scheme_ref`}
            label={`${cardLabel} card number${cardRequired ? " *" : ""}`}
            hint={hints.scheme_ref}
            error={shown("scheme_ref")}
          >
            <input
              className="regid__input"
              value={value.scheme_ref}
              onChange={(e) => set({ scheme_ref: e.target.value })}
              placeholder="Card / beneficiary number"
              maxLength={30}
              autoComplete="off"
              {...inputProps("scheme_ref")}
            />
          </Field>
        )}

        {(!general || !value.use_other_id) && (
          <Field
            id={`${uid}-aadhaar`}
            label="Aadhaar number (optional)"
            hint={hints.aadhaar}
            error={shown("aadhaar")}
          >
            <input
              className="regid__input"
              value={formatAadhaar(value.aadhaar)}
              onChange={(e) => set({ aadhaar: aadhaarDigits(e.target.value).slice(0, 12) })}
              placeholder="XXXX XXXX XXXX"
              inputMode="numeric"
              maxLength={14}
              autoComplete="off"
              {...inputProps("aadhaar")}
              aria-required={undefined}
            />
          </Field>
        )}

        {general && value.use_other_id && (
          <>
            <Field id={`${uid}-govt_id_type`} label="Govt ID type *" error={shown("govt_id_type")}>
              <Dropdown
                className="regid__dropdown"
                value={value.govt_id_type}
                options={GOVT_ID_OPTIONS}
                placeholder="Select type"
                onChange={(next) => {
                  set({ govt_id_type: next });
                  touch("govt_id_type")();
                }}
                id={`${uid}-govt_id_type`}
                aria-invalid={shown("govt_id_type") ? true : undefined}
                aria-describedby={shown("govt_id_type") ? `${uid}-govt_id_type-err` : undefined}
              />
            </Field>
            <Field
              id={`${uid}-govt_id`}
              label={hints.govt_id ? "ID number" : "ID number *"}
              hint={hints.govt_id}
              error={shown("govt_id")}
            >
              <input
                className="regid__input"
                value={value.govt_id}
                onChange={(e) => set({ govt_id: e.target.value.toUpperCase() })}
                placeholder={value.govt_id_type === "PAN Card" ? "ABCDE1234F" : "ID number"}
                maxLength={20}
                autoComplete="off"
                {...inputProps("govt_id")}
              />
            </Field>
          </>
        )}
      </div>

      {general && (
        <button
          type="button"
          className="regid__toggle"
          onClick={() => {
            set({ use_other_id: !value.use_other_id });
            setTouched({});
          }}
        >
          {value.use_other_id ? "Use Aadhaar instead" : "No Aadhaar? Use another govt ID"}
        </button>
      )}

      {withFiles && (general || cardNeeded) && (
        <div className="regid__files">
          {general && (
            <CaptureSlot
              label={value.use_other_id ? "ID proof scan" : "Aadhaar scan"}
              facing="environment"
              value={files.id_proof}
              onChange={(item) => setFile("id_proof", item)}
              error={errors.id_proof}
              hint={onFile?.has_id_scan ? SCAN_SAVED : null}
            />
          )}
          {cardNeeded && (
            <CaptureSlot
              label={`${cardLabel} card scan`}
              required={cardRequired}
              facing="environment"
              value={files.scheme_card}
              onChange={(item) => setFile("scheme_card", item)}
              error={errors.scheme_card}
              hint={sameCategory && onFile.has_card_scan ? SCAN_SAVED : null}
            />
          )}
        </div>
      )}

      {withConsent && (
        <ConsentFields
          value={value.consents}
          onChange={(consents) => set({ consents })}
          errors={errors}
        />
      )}
    </div>
  );
}
