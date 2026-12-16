import { useEffect, useRef, useState } from "react";
import FormField from "../ui/FormField";
import usePrintBlob from "../../hooks/usePrintBlob";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import { fetchLabelPreview, useSaveLabelSettings } from "../../queries/hooks/useLabLabels";
import { LABEL_FIELD_OPTIONS, LABEL_LIMITS } from "../../../shared/labLabels";
import "./labLabels.css";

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
  const [preview, setPreview] = useState({ url: "", busy: false, error: "" });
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
    try {
      const blob = await fetchLabelPreview(bodyOf(form));
      if (print) {
        printBlob(blob, "label-preview.pdf");
        setPreview((p) => ({ ...p, busy: false }));
        return;
      }
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = URL.createObjectURL(blob);
      setPreview({ url: previewUrl.current, busy: false, error: "" });
    } catch (err) {
      setPreview((p) => ({ ...p, busy: false, error: errorOf(err, "Could not make the preview") }));
    }
  };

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
    <form className="flow-card" aria-label="Label layout" onSubmit={submit} noValidate>
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Label layout</h2>
      </div>
      <div className="fset__cardsub">
        What is printed on each tube sticker. Match the size to the label roll in the thermal
        printer.
      </div>
      <div className="bill-form lbl-set__size">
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
        <FormField
          label="Case number prefix for Scribe orders"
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
      <fieldset
        className="lbl-set__fields"
        aria-describedby={problems.fields ? "lbl-fields-error" : undefined}
      >
        <legend className="fset__addtitle">Fields to print</legend>
        <div className="lbl-set__grid">
          {LABEL_FIELD_OPTIONS.map((option) => (
            <label key={option.key} className="fset__check">
              <input
                type="checkbox"
                checked={form.fields.includes(option.key)}
                onChange={() => toggle(option.key)}
              />
              {option.label}
            </label>
          ))}
        </div>
        {problems.fields ? (
          <p id="lbl-fields-error" className="bill-dialog__error" role="alert">
            {problems.fields}
          </p>
        ) : null}
      </fieldset>
      <div className="lbl-set__preview">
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
        {preview.error ? (
          <p className="bill-dialog__error" role="alert">
            {preview.error}
          </p>
        ) : null}
        {preview.url ? (
          <iframe
            className="lbl-set__frame"
            title="Label preview"
            src={`${preview.url}#toolbar=0&view=Fit`}
          />
        ) : (
          <p className="fset__hint">The preview uses a sample patient, not real data.</p>
        )}
      </div>
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bill-dialog__actions">
        <button
          type="submit"
          className="flow-btn flow-btn-primary"
          disabled={!dirty || invalid || save.isPending}
        >
          {save.isPending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
