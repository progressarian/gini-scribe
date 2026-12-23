import { useEffect, useRef, useState } from "react";
import FormField from "../ui/FormField";
import InfoTip from "../ui/InfoTip.jsx";
import usePrintBlob from "../../hooks/usePrintBlob";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import { fetchLabelPreview, useSaveLabelSettings } from "../../queries/hooks/useLabLabels";
import { LABEL_FIELD as F, LABEL_FIELD_OPTIONS, LABEL_LIMITS } from "../../../shared/labLabels";
import "./labLabels.css";

const FIELD_GROUPS = [
  { title: "Barcode and case", keys: [F.BARCODE, F.CASE_NO, F.CASE_NO_LABEL, F.TOKEN_NO] },
  {
    title: "Patient",
    keys: [F.PATIENT_NAME, F.AGE, F.SEX, F.MOBILE, F.UHID, F.HEALTH_ID],
  },
  { title: "Sample and tests", keys: [F.SAMPLE_TYPE, F.TUBE_TESTS, F.ALL_TESTS] },
  {
    title: "Dates and doctors",
    keys: [F.COLLECTED_AT, F.PRINTED_AT, F.REFERRAL_DOCTOR, F.CONSULTANT],
  },
];

const fieldLabel = (key) => LABEL_FIELD_OPTIONS.find((option) => option.key === key).label;

const pick = (settings) => ({
  widthMm: String(settings.widthMm),
  heightMm: String(settings.heightMm),
  fontSize: String(settings.fontSize),
  fields: settings.fields,
  floorCasePrefix: settings.floorCasePrefix,
  maxBarcodeLength: String(settings.maxBarcodeLength),
});

const inRange = (value, { min, max }) => {
  const n = Number(value);
  return String(value).trim() !== "" && Number.isFinite(n) && n >= min && n <= max;
};

function problemsOf(form) {
  const problems = {};
  if (!inRange(form.widthMm, LABEL_LIMITS.WIDTH_MM)) {
    problems.widthMm = `Enter a width from ${LABEL_LIMITS.WIDTH_MM.min} to ${LABEL_LIMITS.WIDTH_MM.max} mm`;
  }
  if (!inRange(form.heightMm, LABEL_LIMITS.HEIGHT_MM)) {
    problems.heightMm = `Enter a height from ${LABEL_LIMITS.HEIGHT_MM.min} to ${LABEL_LIMITS.HEIGHT_MM.max} mm`;
  }
  if (!inRange(form.fontSize, LABEL_LIMITS.FONT_SIZE)) {
    problems.fontSize = `Enter a font size from ${LABEL_LIMITS.FONT_SIZE.min} to ${LABEL_LIMITS.FONT_SIZE.max}`;
  }
  if (!/^[A-Z]{1,3}$/.test(form.floorCasePrefix) || form.floorCasePrefix === "G") {
    problems.floorCasePrefix = "Use 1 to 3 capital letters other than G (G is HealthRay's)";
  }
  if (!inRange(form.maxBarcodeLength, LABEL_LIMITS.BARCODE_LENGTH)) {
    problems.maxBarcodeLength = `Enter a length from ${LABEL_LIMITS.BARCODE_LENGTH.min} to ${LABEL_LIMITS.BARCODE_LENGTH.max}`;
  }
  if (!form.fields.length) problems.fields = "Choose at least one thing to print";
  return problems;
}

const bodyOf = (form) => ({
  widthMm: Number(form.widthMm),
  heightMm: Number(form.heightMm),
  fontSize: Number(form.fontSize),
  fields: LABEL_FIELD_OPTIONS.map((o) => o.key).filter((key) => form.fields.includes(key)),
  floorCasePrefix: form.floorCasePrefix,
  maxBarcodeLength: Number(form.maxBarcodeLength),
});

export default function LabelSettingsCard({ settings }) {
  const [form, setForm] = useState(() => pick(settings));
  const [error, setError] = useState("");
  const [preview, setPreview] = useState({ url: "", of: "", busy: false, error: "" });
  const previewUrl = useRef("");
  const save = useSaveLabelSettings();
  const printBlob = usePrintBlob();
  const problems = problemsOf(form);
  const invalid = Object.keys(problems).length > 0;
  const dirty = JSON.stringify(bodyOf(form)) !== JSON.stringify(bodyOf(pick(settings)));

  useEffect(() => {
    if (!dirty) setForm(pick(settings));
  }, [settings]);

  useEffect(() => () => previewUrl.current && URL.revokeObjectURL(previewUrl.current), []);

  const set =
    (key, typed = (v) => v) =>
    (e) =>
      setForm({ ...form, [key]: typed(e.target.value) });
  const toggle = (key) =>
    setForm({
      ...form,
      fields: form.fields.includes(key)
        ? form.fields.filter((k) => k !== key)
        : [...form.fields, key],
    });

  const loadPreview = async (print = false) => {
    setPreview((p) => ({ ...p, busy: true, error: "" }));
    const body = bodyOf(form);
    try {
      const blob = await fetchLabelPreview(body);
      if (print) {
        printBlob(blob, "label-preview.pdf");
        setPreview((p) => ({ ...p, busy: false }));
        return;
      }
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = URL.createObjectURL(blob);
      setPreview({
        url: previewUrl.current,
        of: JSON.stringify(body),
        busy: false,
        error: "",
      });
    } catch (err) {
      setPreview((p) => ({ ...p, busy: false, error: errorOf(err, "Could not make the preview") }));
    }
  };

  const stale = preview.url && preview.of !== JSON.stringify(bodyOf(form));

  const submit = async (e) => {
    e.preventDefault();
    if (invalid) return;
    setError("");
    try {
      const saved = await save.mutateAsync({
        ...bodyOf(form),
        expectedUpdatedAt: settings.updatedAt,
      });
      setForm(pick(saved));
      toast("Label settings saved", "success");
    } catch (err) {
      setError(errorOf(err, "Could not save the label settings"));
    }
  };

  return (
    <form className="flow-card lbl-lay" aria-label="Label layout" onSubmit={submit} noValidate>
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Label layout</h2>
        <InfoTip label="label layout">
          What is printed on each tube sticker. Match the size to the label roll in the thermal
          printer.
        </InfoTip>
      </div>
      <div className="lbl-lay__cols">
        <div className="lbl-lay__main">
          <fieldset className="lbl-lay__group">
            <legend>Sticker size</legend>
            <div className="lbl-lay__row">
              <FormField label="Width (mm)" required error={problems.widthMm}>
                <input
                  className="jb-assign"
                  inputMode="decimal"
                  value={form.widthMm}
                  onChange={set("widthMm")}
                />
              </FormField>
              <FormField label="Height (mm)" required error={problems.heightMm}>
                <input
                  className="jb-assign"
                  inputMode="decimal"
                  value={form.heightMm}
                  onChange={set("heightMm")}
                />
              </FormField>
              <FormField
                label="Font size"
                required
                error={problems.fontSize}
                hint="Long text shrinks to fit"
              >
                <input
                  className="jb-assign"
                  inputMode="decimal"
                  value={form.fontSize}
                  onChange={set("fontSize")}
                />
              </FormField>
            </div>
          </fieldset>
          <fieldset className="lbl-lay__group">
            <legend>Case number and barcode</legend>
            <div className="lbl-lay__row">
              <FormField
                label="Scribe case prefix"
                required
                error={problems.floorCasePrefix}
                hint="HealthRay cases keep their own G number"
              >
                <input
                  className="jb-assign"
                  maxLength={3}
                  value={form.floorCasePrefix}
                  onChange={set("floorCasePrefix", (v) => v.toUpperCase().replace(/[^A-Z]/g, ""))}
                />
              </FormField>
              <FormField
                label="Longest barcode"
                required
                error={problems.maxBarcodeLength}
                hint="Characters the analyzers accept (cobas c 311: 13)"
              >
                <input
                  className="jb-assign"
                  inputMode="numeric"
                  value={form.maxBarcodeLength}
                  onChange={set("maxBarcodeLength", (v) => v.replace(/\D/g, ""))}
                />
              </FormField>
            </div>
          </fieldset>
          <fieldset
            className="lbl-lay__group"
            aria-describedby={problems.fields ? "lbl-fields-error" : undefined}
          >
            <legend>Fields to print</legend>
            {problems.fields ? (
              <p id="lbl-fields-error" className="bill-dialog__error" role="alert">
                {problems.fields}
              </p>
            ) : null}
            <div className="lbl-lay__fields">
              {FIELD_GROUPS.map((group) => (
                <div key={group.title} role="group" aria-label={group.title}>
                  <h3>{group.title}</h3>
                  {group.keys.map((key) => (
                    <label key={key} className="fset__check">
                      <input
                        type="checkbox"
                        checked={form.fields.includes(key)}
                        onChange={() => toggle(key)}
                      />
                      {fieldLabel(key)}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </fieldset>
        </div>
        <section className="lbl-lay__preview" aria-label="Preview">
          <div className="info-tip-row">
            <h3>Preview</h3>
            <InfoTip label="the sample patient">
              The preview uses a sample patient, not real data.
            </InfoTip>
          </div>
          {preview.error ? (
            <p className="bill-dialog__error" role="alert">
              {preview.error}
            </p>
          ) : null}
          {preview.url ? (
            <iframe
              className="lbl-set__frame"
              style={{ aspectRatio: `${form.widthMm} / ${form.heightMm}` }}
              title="Label preview"
              src={`${preview.url}#toolbar=0&view=Fit`}
            />
          ) : (
            <div className="lbl-lay__empty">Press Show preview to see the sticker.</div>
          )}

          {stale ? (
            <p className="lbl-lay__stale" role="status">
              The settings changed. Press Show preview to update it.
            </p>
          ) : null}
          <div className="lbl-set__preview-actions">
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              disabled={invalid || preview.busy}
              onClick={() => loadPreview(false)}
            >
              {preview.busy ? "Making preview…" : "Show preview"}
            </button>
            <button
              type="button"
              className="flow-btn flow-btn-ghost"
              disabled={invalid || preview.busy}
              onClick={() => loadPreview(true)}
            >
              Print a test label
            </button>
          </div>
        </section>
      </div>
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="lbl-lay__save">
        <button
          type="submit"
          className="flow-btn flow-btn-primary"
          disabled={!dirty || invalid || save.isPending}
        >
          {save.isPending ? "Saving…" : "Save"}
        </button>
        {dirty ? <span>You have unsaved changes.</span> : null}
      </div>
    </form>
  );
}
