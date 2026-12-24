import { useCallback, useEffect, useId, useState } from "react";
import { createPortal } from "react-dom";
import api from "../../services/api";
import ReferralSourcePicker, {
  referralSourcePayload,
  SELF_REFERRAL,
} from "../ReferralSourcePicker.jsx";
import { toast } from "../../stores/uiStore";
import useDialog from "../billing/useDialog";
import FormField from "../ui/FormField";
import OptionCards from "../ui/OptionCards";
import DatePicker from "../DatePicker.jsx";
import { UserPen, UserPlus, X } from "lucide-react";
import RegistrationIdentityFields, {
  EMPTY_FILES,
  EMPTY_IDENTITY,
  FILE_LABELS,
  identityChanges,
  identityOnFile,
  identityPayload,
  registrationProblems,
  uploadRegistrationFiles,
} from "../patient/RegistrationIdentityFields.jsx";
import { isValidMobile, MOBILE_HINT, toEntryDigits, toLocal10 } from "../../../shared/phone.js";
import { isValidRefNo, normalizeRefNo, REF_NO_HINT } from "../../../shared/patientRefNo.js";
import { ageFromDob } from "../../../shared/patientIdentity.js";
import "../../styles/flow.css";
import "./NewPatientModal.css";

const SEXES = ["Male", "Female", "Other"];

const SEX_OPTIONS = SEXES.map((s) => ({ value: s, label: s }));

const todayIso = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

const EMPTY = {
  name: "",
  phone: "",
  age: "",
  dob: "",
  sex: "Male",
  address: "",
  email: "",
  file_no: "",
  ref_no: "",
  abha_id: "",
  health_id: "",
};

const formFromPatient = (p) => ({
  ...EMPTY,
  name: p.name || "",
  phone: toLocal10(p.phone),
  age: ageFromDob(String(p.dob || "").slice(0, 10)) || String(p.age ?? ""),
  dob: p.dob ? String(p.dob).slice(0, 10) : "",
  sex: SEXES.includes(p.sex) ? p.sex : "",
  address: p.address || "",
  email: p.email || "",
  file_no: p.file_no || "",
  ref_no: p.ref_no || "",
  abha_id: p.abha_id || "",
});

const responseError = (e, fallback) => e?.response?.data?.error || fallback;

export default function NewPatientModal({ patientId = null, ...props }) {
  return createPortal(
    <div className="flow-root fset patient-dialog-layer">
      {patientId ? (
        <EditPatient key={patientId} patientId={patientId} {...props} />
      ) : (
        <PatientForm {...props} />
      )}
    </div>,
    document.body,
  );
}

function EditPatient({ patientId, onClose, ...props }) {
  const [patient, setPatient] = useState(null);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    setLoadError("");
    try {
      const { data } = await api.get(`/api/patients/${patientId}/registration`);
      setPatient(data);
    } catch (e) {
      setLoadError(responseError(e, "Unable to load this patient's details. Please try again."));
    }
  }, [patientId]);

  useEffect(() => {
    load();
  }, [load]);

  if (patient) return <PatientForm patient={patient} onClose={onClose} {...props} />;
  return (
    <DialogShell title="Edit patient" icon={UserPen} onClose={onClose}>
      {loadError ? (
        <div className="patient-dialog__notice patient-dialog__notice--error" role="alert">
          <p>{loadError}</p>
          <div className="patient-dialog__notice-acts">
            <button
              type="button"
              className="patient-dialog__btn patient-dialog__btn--primary"
              onClick={load}
            >
              Try again
            </button>
          </div>
        </div>
      ) : (
        <p className="patient-dialog__loading" role="status">
          Loading patient details…
        </p>
      )}
    </DialogShell>
  );
}

function DialogShell({
  title,
  subtitle,
  icon: Icon = UserPlus,
  onClose,
  busy = false,
  onSubmit,
  footer = null,
  children,
}) {
  const ref = useDialog(true, () => !busy && onClose());
  const titleId = useId();
  return (
    <div className="flow-dialog-backdrop" role="presentation" onClick={() => !busy && onClose()}>
      <form
        ref={ref}
        className="patient-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit?.();
        }}
        noValidate
      >
        <header className="patient-dialog__head">
          <span className="patient-dialog__icon" aria-hidden="true">
            <Icon size={18} />
          </span>
          <div className="patient-dialog__heading">
            <h2 id={titleId} className="patient-dialog__title">
              {title}
            </h2>
            {subtitle && <p className="patient-dialog__subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="patient-dialog__close"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </header>
        <div className="patient-dialog__body">{children}</div>
        {footer && <footer className="patient-dialog__foot">{footer}</footer>}
      </form>
    </div>
  );
}

function Section({ title, aside = null, children }) {
  const headingId = useId();
  return (
    <section className="patient-dialog__group" aria-labelledby={headingId}>
      <div className="patient-dialog__group-head">
        <h3 id={headingId} className="patient-dialog__group-title">
          {title}
        </h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

const savedReferral = (answer) =>
  answer
    ? {
        answer_type: answer.answer_type,
        doctor_id: answer.doctor_id,
        free_text: answer.free_text || "",
      }
    : null;

function EditReferral({ saved, value, onChange }) {
  if (!saved.available) {
    return (
      <p className="flow-muted">
        Referral details can’t be loaded right now. Other changes can still be saved.
      </p>
    );
  }
  if (saved.answer?.answer_type === "doctor") {
    return (
      <div className="refsrc">
        <span className="refsrc__label">Referred by</span>
        <div className="refsrc__picked">
          <span className="refsrc__picked-name">{saved.answer.doctor_name || "A doctor"}</span>
          <span className="refsrc__picked-meta">
            Already counted as this doctor’s referral, so it can’t be changed here.
          </span>
        </div>
      </div>
    );
  }
  return (
    <ReferralSourcePicker value={value} onChange={onChange} required={Boolean(saved.answer)} />
  );
}

function PatientForm({ patient = null, onClose, onSaved, initial = {} }) {
  const isEdit = Boolean(patient);
  const [f, setF] = useState(() => (isEdit ? formFromPatient(patient) : { ...EMPTY, ...initial }));
  const [referralSource, setReferralSource] = useState(() =>
    isEdit ? savedReferral(patient.referral.answer) : SELF_REFERRAL,
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [refNoError, setRefNoError] = useState("");
  const [dupe, setDupe] = useState(null);
  const [more, setMore] = useState(false);
  const [identity, setIdentity] = useState(() =>
    isEdit ? identityOnFile(patient.identity) : EMPTY_IDENTITY,
  );
  const [files, setFiles] = useState(EMPTY_FILES);
  const [idErrs, setIdErrs] = useState({});
  const [created, setCreated] = useState(null);
  const [failedFiles, setFailedFiles] = useState([]);

  const set = (k, v) => setF((s) => ({ ...s, [k]: v }));
  const setDob = (value) =>
    setF((s) => ({ ...s, dob: value || "", age: value ? ageFromDob(value) || s.age : s.age }));
  const setAge = (value) =>
    setF((s) => ({ ...s, dob: "", age: value.replace(/\D/g, "").slice(0, 3) }));
  const phoneOk = !f.phone || isValidMobile(f.phone);
  const refNo = normalizeRefNo(f.ref_no);
  const refNoOk = isValidRefNo(refNo);
  const referral = referralSourcePayload(referralSource);
  const referralOk = Boolean(referral) || (isEdit && !referralSource);
  const canSave = f.name.trim() && phoneOk && refNoOk && (f.age || f.dob) && f.sex && referralOk;

  const findDuplicate = async () => {
    try {
      if (isValidMobile(f.phone)) {
        const { data } = await api.get(`/api/patients?q=${f.phone}&limit=3`);
        const hit = (data?.data || data || []).find((p) => toLocal10(p.phone) === f.phone);
        if (hit) return hit;
      }
      if (f.name.trim() && f.age && f.sex) {
        const { data } = await api.get(
          `/api/patients/check-duplicate?name=${encodeURIComponent(f.name.trim())}&age=${f.age}&sex=${f.sex}`,
        );
        if (data?.exists) return data.patient;
      }
    } catch {
      return null;
    }
    return null;
  };

  const demographics = () => ({
    name: f.name.trim(),
    phone: f.phone ? `91${f.phone}` : undefined,
    age: f.age ? parseInt(f.age) : undefined,
    dob: f.dob || undefined,
    sex: f.sex || undefined,
    address: f.address.trim() || undefined,
    email: f.email.trim() || undefined,
    file_no: f.file_no.trim() || undefined,
    abha_id: f.abha_id.trim() || undefined,
  });

  const showSaveError = (e) => {
    const data = e?.response?.data;
    if (data?.field === "ref_no") {
      setRefNoError(data.error);
      return;
    }
    if (data?.fields) setIdErrs(data.fields);
    setErr(responseError(e, "Unable to save the patient. Please try again."));
  };

  const identityReady = () => {
    const problems = registrationProblems(identity, files, {
      withConsent: false,
      onFile: patient?.identity,
    });
    setIdErrs(problems);
    const [first] = Object.values(problems);
    if (first) setErr(first);
    return !first;
  };

  const saveEdit = async () => {
    if (!identityReady()) return;
    const before = referralSourcePayload(savedReferral(patient.referral.answer));
    const referralChanged = referral && JSON.stringify(referral) !== JSON.stringify(before);
    const { data } = await api.put(`/api/patients/${patient.id}`, {
      ...demographics(),
      ref_no: refNo,
      ...identityChanges(identity, patient.identity),
      ...(referralChanged ? { referral_source: referral } : null),
      registration: "desk",
    });
    if (referralChanged && !data._referralSaved) {
      toast("The referral could not be changed. Other details were saved.", "error");
    }
    setCreated(data);
    await saveFiles(data, files);
  };

  const saveNew = async (force) => {
    if (!identityReady()) return;
    if (!force) {
      const hit = await findDuplicate();
      if (hit) {
        setDupe(hit);
        return;
      }
    }
    const { data } = await api.post("/api/patients", {
      ...demographics(),
      ref_no: refNo || undefined,
      health_id: f.health_id.trim() || undefined,
      ...identityPayload(identity),
      referral_source: referral,
      registration: "desk",
      consent_in_app: true,
    });
    if (data._isNew === false) {
      toast(`Updated existing record · File ${data.file_no}`, "success");
      onSaved(data, { isNew: false });
      return;
    }
    setCreated(data);
    await saveFiles(data, files);
  };

  const save = async (force = false) => {
    setErr("");
    setRefNoError("");
    if (!canSave || saving) return;
    setSaving(true);
    try {
      if (isEdit) await saveEdit();
      else await saveNew(force);
    } catch (e) {
      showSaveError(e);
    } finally {
      setSaving(false);
    }
  };

  const saveFiles = async (saved, toSave) => {
    const { failed } = await uploadRegistrationFiles(saved.id, toSave);
    setFailedFiles(failed);
    if (failed.length) return;
    toast(`${isEdit ? "Saved" : "Registered"} ${saved.name} · File ${saved.file_no}`, "success");
    onSaved(saved, { isNew: !isEdit });
  };

  const retryFiles = async () => {
    setSaving(true);
    await saveFiles(created, Object.fromEntries(failedFiles.map((k) => [k, files[k]])));
    setSaving(false);
  };

  const refNoMessage = refNoError || (refNoOk ? "" : `Ref no ${REF_NO_HINT}`);

  return (
    <DialogShell
      title={isEdit ? "Edit patient" : "Register new patient"}
      subtitle={
        isEdit
          ? `${patient.name || "Unnamed"} · File ${patient.file_no || "not set"}`
          : "A file number is created automatically unless you enter one."
      }
      icon={isEdit ? UserPen : UserPlus}
      onClose={onClose}
      busy={saving}
      onSubmit={() => save(false)}
      footer={
        <>
          <span className="patient-dialog__required-note">
            <span aria-hidden="true">*</span> Required
          </span>
          <button
            type="button"
            className="patient-dialog__btn patient-dialog__btn--ghost"
            onClick={onClose}
            disabled={saving}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="patient-dialog__btn patient-dialog__btn--primary"
            disabled={!canSave || saving || Boolean(created)}
          >
            {saving ? "Saving…" : isEdit ? "Save changes" : "Register patient"}
          </button>
        </>
      }
    >
      {dupe && (
        <div className="patient-dialog__notice patient-dialog__notice--warn" role="alert">
          <p>
            <b>{dupe.name}</b> ({[dupe.file_no, dupe.phone].filter(Boolean).join(" · ")}) already
            exists. Use that record instead of creating a second chart.
          </p>
          <div className="patient-dialog__notice-acts">
            <button
              type="button"
              className="patient-dialog__btn patient-dialog__btn--primary"
              onClick={() => onSaved(dupe, { isNew: false })}
            >
              Use existing
            </button>
            <button
              type="button"
              className="patient-dialog__btn patient-dialog__btn--ghost"
              onClick={() => {
                setDupe(null);
                save(true);
              }}
            >
              Create anyway
            </button>
          </div>
        </div>
      )}

      {err && (
        <div className="patient-dialog__notice patient-dialog__notice--error" role="alert">
          <p>{err}</p>
        </div>
      )}

      <Section title="Patient details">
        <div className="patient-dialog__grid">
          <FormField className="flow-field patient-dialog__span2" label="Full name" required>
            <input
              value={f.name}
              autoComplete="off"
              placeholder="As on the ID proof"
              onChange={(e) => set("name", e.target.value)}
            />
          </FormField>
          <FormField
            className="flow-field"
            label="Phone (WhatsApp)"
            error={phoneOk ? null : `${MOBILE_HINT}.`}
          >
            <input
              type="tel"
              inputMode="numeric"
              placeholder="10-digit mobile"
              value={f.phone}
              onChange={(e) => set("phone", toEntryDigits(e.target.value))}
            />
          </FormField>
          <FormField
            className="flow-field"
            label="Ref no (HealthRay)"
            hint={refNoMessage ? null : "Works like a file number"}
            error={refNoMessage || null}
          >
            <input
              placeholder="P_155780"
              autoComplete="off"
              value={f.ref_no}
              onChange={(e) => {
                setRefNoError("");
                set("ref_no", e.target.value.toUpperCase());
              }}
            />
          </FormField>
          <FormField
            className="flow-field"
            label="Age"
            required
            hint={f.dob ? "Worked out from the date of birth" : "Or pick the date of birth"}
          >
            <input
              type="text"
              inputMode="numeric"
              placeholder="Years"
              value={f.age}
              onChange={(e) => setAge(e.target.value)}
            />
          </FormField>
          <FormField className="flow-field" label="Date of birth">
            <DatePicker
              value={f.dob}
              maxDate={todayIso()}
              yearNav
              placeholder="DD/MM/YYYY"
              onChange={setDob}
            />
          </FormField>
          <div className="patient-dialog__span2">
            <OptionCards
              legend="Sex *"
              compact
              options={SEX_OPTIONS}
              value={f.sex}
              onSelect={(v) => set("sex", v)}
            />
          </div>
          <FormField className="flow-field patient-dialog__span2" label="Address">
            <input
              value={f.address}
              placeholder="House no, street, city"
              onChange={(e) => set("address", e.target.value)}
            />
          </FormField>
        </div>

        <button
          type="button"
          className="patient-dialog__more"
          aria-expanded={more}
          onClick={() => setMore((m) => !m)}
        >
          {more ? "Hide file number, ABHA and email" : "Add file number, ABHA or email"}
        </button>

        {more && (
          <div className="patient-dialog__grid patient-dialog__more-fields">
            <FormField className="flow-field" label="File number">
              <input
                placeholder="Auto"
                value={f.file_no}
                onChange={(e) => set("file_no", e.target.value)}
              />
            </FormField>
            <FormField className="flow-field" label="Email">
              <input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} />
            </FormField>
            <FormField className="flow-field" label="ABHA id">
              <input value={f.abha_id} onChange={(e) => set("abha_id", e.target.value)} />
            </FormField>
            {!isEdit && (
              <FormField className="flow-field" label="Health id">
                <input value={f.health_id} onChange={(e) => set("health_id", e.target.value)} />
              </FormField>
            )}
          </div>
        )}
      </Section>

      <Section title="Category and ID">
        <RegistrationIdentityFields
          value={identity}
          onChange={(v) => {
            setIdentity(v);
            setIdErrs({});
          }}
          errors={idErrs}
          withConsent={false}
          files={files}
          onFilesChange={(next) => {
            setFiles(next);
            setIdErrs((e) => ({ ...e, id_proof: null, scheme_card: null }));
          }}
          onFile={patient?.identity}
        />
      </Section>
      <Section title="Referral">
        {isEdit ? (
          <EditReferral
            saved={patient.referral}
            value={referralSource}
            onChange={setReferralSource}
          />
        ) : (
          <ReferralSourcePicker value={referralSource} onChange={setReferralSource} />
        )}
      </Section>

      {created && failedFiles.length > 0 && (
        <div className="patient-dialog__notice patient-dialog__notice--error" role="alert">
          <p>
            <b>{created.name}</b> ({created.file_no}) is {isEdit ? "saved" : "registered"}, but the{" "}
            {failedFiles.map((k) => FILE_LABELS[k]).join(", ")} could not be saved.
            {!isEdit && " The patient stays “ID pending” until it is."}
          </p>
          <div className="patient-dialog__notice-acts">
            <button
              type="button"
              className="patient-dialog__btn patient-dialog__btn--primary"
              onClick={retryFiles}
              disabled={saving}
            >
              {saving ? "Retrying…" : "Retry upload"}
            </button>
            <button
              type="button"
              className="patient-dialog__btn patient-dialog__btn--ghost"
              onClick={() => onSaved(created, { isNew: !isEdit })}
              disabled={saving}
            >
              Continue without it
            </button>
          </div>
        </div>
      )}
    </DialogShell>
  );
}
