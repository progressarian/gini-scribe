import { useId } from "react";
import useAuthStore from "../../stores/authStore";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import { DIAGNOSIS_TEXT_MAX } from "../../../shared/diagnosisText.js";
import "./DiagnosisTextBox.css";

const savedAt = (iso) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

const rowsFor = (text) => Math.min(Math.max(text.split("\n").length + 1, 6), 20);

export default function DiagnosisTextBox({ editor, editable = false, onToast }) {
  const me = useAuthStore((s) => s.currentDoctor);
  const hintId = useId();
  const { data, text, dirty, stale, removing, missing, saving } = editor;

  if (!data) {
    return editor.isError ? (
      <p className="dx-text__note dx-text__note--bad" role="alert">
        Diagnoses could not be loaded.{" "}
        <button type="button" className="st-btn st-btn-g" onClick={() => editor.refetch()}>
          Try again
        </button>
      </p>
    ) : (
      <p className="dx-text__note">Loading diagnoses…</p>
    );
  }

  const canWrite = editable && data.ready && hasCapability(me, CAPABILITIES.CLINICAL_WRITE);
  const save = async () => {
    try {
      if (await editor.save()) onToast?.("✓ Diagnoses saved");
    } catch (e) {
      onToast?.(e.message);
    }
  };

  return (
    <div className="dx-text">
      <textarea
        className="cp-text dx-text__input"
        aria-label="Diagnoses"
        aria-describedby={hintId}
        rows={rowsFor(text)}
        maxLength={DIAGNOSIS_TEXT_MAX}
        value={text}
        readOnly={!canWrite}
        disabled={saving}
        placeholder={canWrite ? "Write the diagnoses, one per line" : "No diagnoses recorded."}
        onChange={(e) => editor.setText(e.target.value)}
      />
      <p className="dx-text__note" id={hintId}>
        One diagnosis per line.{" "}
        {data.version
          ? `Prints on the prescription as written · saved ${savedAt(data.version.createdAt)}${
              data.version.authorName ? ` by ${data.version.authorName}` : ""
            }`
          : "Once saved, it prints on the prescription exactly as written."}
      </p>

      {!data.ready && (
        <p className="dx-text__note dx-text__note--warn">
          Editing needs a database update first. Ask an administrator to run the diagnosis text
          migration.
        </p>
      )}

      {canWrite && missing.length > 0 && (
        <p className="dx-text__note dx-text__note--warn">
          On the patient&apos;s record but not in this text: {missing.join(", ")}.{" "}
          <button
            type="button"
            className="st-btn st-btn-g"
            onClick={() => editor.setText([text.trimEnd(), ...missing].filter(Boolean).join("\n"))}
          >
            Add to text
          </button>
        </p>
      )}

      {canWrite && removing.length > 0 && (
        <p className="dx-text__note dx-text__note--warn" role="status">
          Saving will remove from the diagnosis list: {removing.join(", ")}.
        </p>
      )}

      {canWrite && stale && (
        <div className="dx-text__stale" role="alert">
          <p className="dx-text__note dx-text__note--warn">
            Someone else saved the diagnoses while you were typing. Their text:
          </p>
          <p className="dx-text__theirs">{data.text}</p>
          <button type="button" className="st-btn st-btn-g" onClick={editor.rebase}>
            I have checked it — save mine
          </button>
        </div>
      )}

      {canWrite && dirty && (
        <div className="dx-text__actions">
          <button
            type="button"
            className="st-btn st-btn-tl"
            disabled={saving || stale}
            onClick={save}
          >
            {saving ? "Saving…" : "Save diagnoses"}
          </button>
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={saving}
            onClick={editor.discard}
          >
            Discard changes
          </button>
          <span className="dx-text__note">Not saved yet</span>
        </div>
      )}
    </div>
  );
}
