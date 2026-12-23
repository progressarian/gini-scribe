import { useState } from "react";
import { Pencil } from "lucide-react";
import FormField from "../ui/FormField";
import InfoTip from "../ui/InfoTip.jsx";
import Dropdown from "../ui/Dropdown";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import {
  useCreateAnalyzerModel,
  useUpdateAnalyzerModel,
} from "../../queries/hooks/useLabAnalyzers";
import "./labAnalyzers.css";

const EMPTY = {
  code: "",
  vendor: "",
  name: "",
  driver: "",
  supportsHostQuery: false,
  maxBarcodeLength: "13",
  queryTimeoutS: "10",
  noOrderReply: "no_order",
};

const NO_ORDER_OPTIONS = [
  { value: "no_order", label: "Tell it there is no order (it may run its default tests)" },
  { value: "skip", label: "Tell it not to sample the tube" },
];

const codeTyped = (value) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, 40);

function problemsOf(draft, isNew) {
  const problems = {};
  if (isNew && !/^[a-z0-9][a-z0-9-]{1,39}$/.test(draft.code)) {
    problems.code = "Use lower-case letters, digits and dashes, e.g. sysmex-xn330";
  }
  if (!draft.vendor.trim()) problems.vendor = "Enter the maker, e.g. Sysmex";
  if (!draft.name.trim()) problems.name = "Enter the model name, e.g. XN-330";
  if (!draft.driver) problems.driver = "Pick the driver the bridge uses for this model";
  const length = Number(draft.maxBarcodeLength);
  if (!Number.isInteger(length) || length < 4 || length > 40) {
    problems.maxBarcodeLength = "Enter 4 to 40";
  }
  const timeout = Number(draft.queryTimeoutS);
  if (!Number.isInteger(timeout) || timeout < 2 || timeout > 120) {
    problems.queryTimeoutS = "Enter 2 to 120 seconds";
  }
  return problems;
}

const bodyOf = (draft) => ({
  vendor: draft.vendor.trim(),
  name: draft.name.trim(),
  driver: draft.driver,
  supportsHostQuery: draft.supportsHostQuery,
  maxBarcodeLength: Number(draft.maxBarcodeLength),
  queryTimeoutS: Number(draft.queryTimeoutS),
  noOrderReply: draft.noOrderReply,
});

function ModelEditor({ model, drivers, onDone }) {
  const [draft, setDraft] = useState(
    model
      ? {
          code: model.code,
          vendor: model.vendor,
          name: model.name,
          driver: model.driver,
          supportsHostQuery: model.supportsHostQuery,
          maxBarcodeLength: String(model.maxBarcodeLength),
          queryTimeoutS: String(model.queryTimeoutS),
          noOrderReply: model.noOrderReply || "no_order",
        }
      : EMPTY,
  );
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const create = useCreateAnalyzerModel();
  const update = useUpdateAnalyzerModel();
  const pending = create.isPending || update.isPending;
  const problems = touched ? problemsOf(draft, !model) : {};
  const digits = (key) => (e) => setDraft({ ...draft, [key]: e.target.value.replace(/\D/g, "") });

  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(problemsOf(draft, !model)).length) return;
    setError("");
    try {
      const saved = model
        ? await update.mutateAsync({
            id: model.id,
            ...bodyOf(draft),
            expectedUpdatedAt: model.updatedAt,
          })
        : await create.mutateAsync({ code: draft.code, ...bodyOf(draft) });
      toast(`${model ? "Saved" : "Added"} ${saved.vendor} ${saved.name}`, "success");
      if (!model) setDraft(EMPTY);
      setTouched(false);
      onDone();
    } catch (err) {
      setError(errorOf(err, "Could not save the model"));
    }
  };

  return (
    <form
      aria-label={model ? `Edit ${model.name}` : "Add analyzer model"}
      onSubmit={submit}
      noValidate
    >
      <div className="bill-form lan-form lan-form--wide">
        {model ? null : (
          <FormField label="Code" required error={problems.code} hint="Never changes once saved">
            <input
              className="jb-assign"
              maxLength={40}
              placeholder="e.g. sysmex-xn330"
              value={draft.code}
              onChange={(e) => setDraft({ ...draft, code: codeTyped(e.target.value) })}
            />
          </FormField>
        )}
        <FormField label="Maker" required error={problems.vendor}>
          <input
            className="jb-assign"
            maxLength={60}
            value={draft.vendor}
            onChange={(e) => setDraft({ ...draft, vendor: e.target.value })}
          />
        </FormField>
        <FormField label="Model name" required error={problems.name}>
          <input
            className="jb-assign"
            maxLength={80}
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </FormField>
        <FormField
          label="Driver"
          required
          error={problems.driver}
          hint="Only drivers a bridge has reported, or one already in use, are listed"
        >
          <Dropdown
            value={draft.driver}
            placeholder="Pick a driver"
            options={drivers.map((d) => ({ value: d, label: d }))}
            onChange={(driver) => setDraft({ ...draft, driver })}
          />
        </FormField>
        <FormField label="Longest barcode it reads" required error={problems.maxBarcodeLength}>
          <input
            className="jb-assign"
            inputMode="numeric"
            maxLength={2}
            value={draft.maxBarcodeLength}
            onChange={digits("maxBarcodeLength")}
          />
        </FormField>
        <FormField label="Order query timeout (seconds)" required error={problems.queryTimeoutS}>
          <input
            className="jb-assign"
            inputMode="numeric"
            maxLength={3}
            value={draft.queryTimeoutS}
            onChange={digits("queryTimeoutS")}
          />
        </FormField>
        <label className="lan-check">
          <input
            type="checkbox"
            checked={draft.supportsHostQuery}
            onChange={(e) => setDraft({ ...draft, supportsHostQuery: e.target.checked })}
          />
          Can ask Scribe for orders (host query)
        </label>
        {draft.supportsHostQuery ? (
          <FormField
            label="When Scribe has no order for a tube"
            hint="A cancelled tube is always told not to be sampled"
          >
            <Dropdown
              value={draft.noOrderReply}
              options={NO_ORDER_OPTIONS}
              onChange={(noOrderReply) => setDraft({ ...draft, noOrderReply })}
            />
          </FormField>
        ) : null}
      </div>
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bill-dialog__actions">
        {model ? (
          <button type="button" className="flow-btn flow-btn-ghost" onClick={onDone}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="flow-btn flow-btn-primary" disabled={pending}>
          {pending ? "Saving…" : model ? "Save model" : "+ Add model"}
        </button>
      </div>
    </form>
  );
}

export default function ModelsCard({ models, drivers }) {
  const [editing, setEditing] = useState(null);
  return (
    <section className="flow-card bill-stack" aria-label="Analyzer models">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Analyzer models</h2>
        <InfoTip label="analyzer models">
          Codes are kept per model, so two machines of the same model share one code list.
        </InfoTip>
        <span className="fset__count">{models.length}</span>
      </div>
      <div className="fset__scroll">
        <table className="flow-table" aria-label="Analyzer models">
          <thead>
            <tr>
              <th>Model</th>
              <th>Driver</th>
              <th>Host query</th>
              <th>Longest barcode</th>
              <th>Analyzers</th>
              <th>Codes</th>
              <th className="bill-items__actions-head">Actions</th>
            </tr>
          </thead>
          <tbody>
            {models.map((model) =>
              editing === model.id ? (
                <tr key={model.id}>
                  <td colSpan={7}>
                    <ModelEditor model={model} drivers={drivers} onDone={() => setEditing(null)} />
                  </td>
                </tr>
              ) : (
                <tr key={model.id}>
                  <td data-label="Model">
                    <strong>
                      {model.vendor} {model.name}
                    </strong>
                    <div className="flow-muted">{model.code}</div>
                  </td>
                  <td data-label="Driver">{model.driver}</td>
                  <td data-label="Host query">{model.supportsHostQuery ? "Yes" : "No"}</td>
                  <td data-label="Longest barcode">{model.maxBarcodeLength}</td>
                  <td data-label="Analyzers">{model.analyzerCount}</td>
                  <td data-label="Codes">{model.codeCount}</td>
                  <td data-label="" className="bill-items__actions">
                    <button
                      type="button"
                      className="bill-icon-btn"
                      aria-label={`Edit ${model.vendor} ${model.name}`}
                      title="Edit"
                      onClick={() => setEditing(model.id)}
                    >
                      <Pencil size={15} aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      <div className="fset__add">
        <div className="fset__addtitle">Add analyzer model</div>
        <ModelEditor drivers={drivers} onDone={() => {}} />
      </div>
    </section>
  );
}
