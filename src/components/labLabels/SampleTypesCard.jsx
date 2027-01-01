import { useState } from "react";
import { Pencil, Power, PowerOff } from "lucide-react";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import FormField from "../ui/FormField";
import InfoTip from "../ui/InfoTip.jsx";
import ConfirmModal from "../ui/ConfirmModal";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import {
  useCreateSampleType,
  useSampleTypes,
  useSetSampleTypeActive,
  useUpdateSampleType,
} from "../../queries/hooks/useLabLabels";
import TubeHexInput from "./TubeHexInput";
import TubeSwatch from "./TubeSwatch";
import { LABEL_LIMITS, SAMPLE_SUFFIX_PATTERN, TUBE_HEX_PATTERN } from "../../../shared/labLabels";
import TableLoading from "../ui/TableLoading";
import "./labLabels.css";

const EMPTY = { name: "", suffix: "", tubeColour: "", tubeHex: "", defaultStickers: "1" };

const suffixTyped = (value) =>
  value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);

function problemsOf(draft) {
  const problems = {};
  if (draft.name.trim().length < 2) problems.name = "Enter the sample name, e.g. Serum";
  if (!SAMPLE_SUFFIX_PATTERN.test(draft.suffix)) {
    problems.suffix = "Use 1 to 6 capital letters or digits, e.g. S";
  }
  if (draft.tubeHex && !TUBE_HEX_PATTERN.test(draft.tubeHex)) {
    problems.tubeHex = "Use # and 6 letters or digits, e.g. #7B3FA0";
  }
  const stickers = Number(draft.defaultStickers);
  if (
    !Number.isInteger(stickers) ||
    stickers < LABEL_LIMITS.STICKERS.min ||
    stickers > LABEL_LIMITS.STICKERS.max
  ) {
    problems.defaultStickers = `Enter ${LABEL_LIMITS.STICKERS.min} to ${LABEL_LIMITS.STICKERS.max}`;
  }
  return problems;
}

const bodyOf = (draft) => ({
  name: draft.name.trim(),
  suffix: draft.suffix,
  tubeColour: draft.tubeColour.trim() || null,
  tubeHex: draft.tubeHex || null,
  defaultStickers: Number(draft.defaultStickers),
});

function SampleTypeFields({ draft, setDraft, problems }) {
  const set =
    (key, typed = (v) => v) =>
    (e) =>
      setDraft({ ...draft, [key]: typed(e.target.value) });
  return (
    <div className="bill-form lbl-set__type">
      <FormField label="Sample name" required error={problems.name}>
        <input
          className="jb-assign"
          maxLength={60}
          placeholder="e.g. Serum"
          value={draft.name}
          onChange={set("name")}
        />
      </FormField>
      <FormField
        label="Barcode suffix"
        required
        error={problems.suffix}
        hint="Added after the case number, e.g. G22737-S"
      >
        <input
          className="jb-assign"
          maxLength={6}
          placeholder="e.g. S"
          value={draft.suffix}
          onChange={set("suffix", suffixTyped)}
        />
      </FormField>
      <FormField label="Tube colour">
        <input
          className="jb-assign"
          maxLength={30}
          placeholder="e.g. Red top"
          value={draft.tubeColour}
          onChange={set("tubeColour")}
        />
      </FormField>
      <FormField
        label="Tube colour code"
        error={problems.tubeHex}
        hint="Pick the colour or type its hex code"
      >
        <TubeHexInput
          value={draft.tubeHex}
          onChange={(tubeHex) => setDraft({ ...draft, tubeHex })}
        />
      </FormField>
      <FormField label="Stickers per tube" required error={problems.defaultStickers}>
        <input
          className="jb-assign"
          inputMode="numeric"
          maxLength={2}
          value={draft.defaultStickers}
          onChange={set("defaultStickers", (v) => v.replace(/\D/g, ""))}
        />
      </FormField>
    </div>
  );
}

function AddSampleType() {
  const [draft, setDraft] = useState(EMPTY);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const create = useCreateSampleType();
  const problems = touched ? problemsOf(draft) : {};
  const submit = async (e) => {
    e.preventDefault();
    setTouched(true);
    if (Object.keys(problemsOf(draft)).length) return;
    setError("");
    try {
      const created = await create.mutateAsync(bodyOf(draft));
      toast(`Added ${created.name} (${created.suffix})`, "success");
      setDraft(EMPTY);
      setTouched(false);
    } catch (err) {
      setError(errorOf(err, "Could not add the sample type"));
    }
  };
  return (
    <form aria-label="Add sample type" onSubmit={submit} noValidate>
      <SampleTypeFields draft={draft} setDraft={setDraft} problems={problems} />
      {error ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="bill-dialog__actions">
        <button type="submit" className="flow-btn flow-btn-primary" disabled={create.isPending}>
          {create.isPending ? "Adding…" : "+ Add sample type"}
        </button>
      </div>
    </form>
  );
}

function SampleTypeRow({ type, onToggle }) {
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const update = useUpdateSampleType();

  if (draft) {
    const problems = problemsOf(draft);
    const save = async () => {
      if (Object.keys(problems).length) return;
      setError("");
      try {
        await update.mutateAsync({
          id: type.id,
          ...bodyOf(draft),
          expectedUpdatedAt: type.updatedAt,
        });
        toast(`Saved ${draft.name.trim()}`, "success");
        setDraft(null);
      } catch (err) {
        setError(errorOf(err, "Could not save the sample type"));
      }
    };
    return (
      <tr>
        <td colSpan={6}>
          <SampleTypeFields draft={draft} setDraft={setDraft} problems={problems} />
          {error ? (
            <p className="bill-dialog__error" role="alert">
              {error}
            </p>
          ) : null}
        </td>
        <td className="bill-items__actions">
          <button
            type="button"
            className="flow-btn flow-btn-primary flow-btn-mini"
            disabled={update.isPending || Object.keys(problems).length > 0}
            onClick={save}
          >
            Save
          </button>
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => setDraft(null)}
          >
            Cancel
          </button>
        </td>
      </tr>
    );
  }

  return (
    <tr className={type.isActive ? "" : "fset__row--off"}>
      <td data-label="Suffix">
        <strong>{type.suffix}</strong>
      </td>
      <td data-label="Sample">{type.name}</td>
      <td data-label="Tube">
        <span className="lbl-tube">
          <TubeSwatch hex={type.tubeHex} />
          <span>
            {type.tubeColour || (type.tubeHex ? "" : "—")}
            {type.tubeHex ? <span className="lbl-tube__hex">{type.tubeHex}</span> : null}
          </span>
        </span>
      </td>
      <td data-label="Stickers">{type.defaultStickers}</td>
      <td data-label="Reports">{type.reportCount}</td>
      <td data-label="Status">
        <span className={`bill-status disc-status--${type.isActive ? "on" : "off"}`}>
          {type.isActive ? "On" : "Off"}
        </span>
      </td>
      <td data-label="" className="bill-items__actions">
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`Edit ${type.name}`}
          title="Edit"
          onClick={() =>
            setDraft({
              name: type.name,
              suffix: type.suffix,
              tubeColour: type.tubeColour || "",
              tubeHex: type.tubeHex || "",
              defaultStickers: String(type.defaultStickers),
            })
          }
        >
          <Pencil size={15} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="bill-icon-btn"
          aria-label={`${type.isActive ? "Turn off" : "Turn on"} ${type.name}`}
          title={type.isActive ? "Turn off" : "Turn on"}
          onClick={() => onToggle(type)}
        >
          {type.isActive ? (
            <PowerOff size={15} aria-hidden="true" />
          ) : (
            <Power size={15} aria-hidden="true" />
          )}
        </button>
      </td>
    </tr>
  );
}

export default function SampleTypesCard() {
  const {
    data: types = [],
    isLoading,
    isFetching,
    isError,
    refetch,
  } = useSampleTypes({ includeInactive: true });
  const setActive = useSetSampleTypeActive();
  const [confirming, setConfirming] = useState(null);
  const [error, setError] = useState("");

  const toggle = async (type) => {
    setError("");
    try {
      await setActive.mutateAsync({
        id: type.id,
        active: !type.isActive,
        expectedUpdatedAt: type.updatedAt,
      });
      toast(`${type.name} turned ${type.isActive ? "off" : "on"}`, "success");
      setConfirming(null);
    } catch (err) {
      setError(errorOf(err, "Could not change the sample type"));
    }
  };

  return (
    <section className="flow-card bill-stack" aria-label="Sample types">
      <div className="fset__cardhead">
        <h2 className="flow-sec-title">Sample types</h2>
        <InfoTip label="sample types">
          One tube per sample type. The suffix goes after the case number on the barcode. Types
          linked to HealthRay use HealthRay&apos;s own letters, so keep those suffixes the same.
        </InfoTip>
        <span className="fset__count">{types.filter((t) => t.isActive).length}</span>
      </div>
      {isLoading ? (
        <LoadingRows label="Loading the sample types…" type="table" rows={5} />
      ) : isError ? (
        <div className="fset__cardsub">
          Could not load the sample types.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : types.length ? (
        <div className="fset__scroll">
          <TableLoading loading={isFetching} />
          <table className="flow-table" aria-label="Sample types">
            <thead>
              <tr>
                <th>Suffix</th>
                <th>Sample</th>
                <th>Tube</th>
                <th>Stickers</th>
                <th>Reports</th>
                <th>Status</th>
                <th className="bill-items__actions-head">Actions</th>
              </tr>
            </thead>
            <tbody>
              {types.map((type) => (
                <SampleTypeRow
                  key={type.id}
                  type={type}
                  onToggle={(t) => (t.isActive ? setConfirming(t) : toggle(t))}
                />
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="fset__cardsub">
          No sample types yet. Add one below to start printing labels.
        </div>
      )}
      <div className="fset__add">
        <div className="fset__addtitle">Add sample type</div>
        <AddSampleType />
      </div>
      <ConfirmModal
        open={Boolean(confirming)}
        title={confirming ? `Turn off ${confirming.name}?` : ""}
        message={
          confirming ? (
            <p>
              New labels will no longer use the {confirming.suffix} suffix, and{" "}
              {confirming.reportCount} report(s) linked to it will need another sample type. Labels
              already printed are not changed. You can turn it back on later.
            </p>
          ) : null
        }
        confirmLabel="Turn off"
        busy={setActive.isPending}
        error={error || null}
        onConfirm={() => toggle(confirming)}
        onCancel={() => {
          setConfirming(null);
          setError("");
        }}
      />
      {error && !confirming ? (
        <p className="bill-dialog__error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
