import { useEffect, useRef, useState } from "react";
import { useRxNotes, useSaveRxNotes } from "../../../queries/hooks/useRxNotes";

export default function RxNotesSection({
  visitId,
  station = "doctor",
  readOnly = false,
  onToast,
  onUnsaved,
  flushRef,
}) {
  const { data, isLoading, isError, refetch } = useRxNotes(visitId, station);
  const save = useSaveRxNotes(visitId, station);
  const [notes, setNotes] = useState(null);
  const [savedText, setSavedText] = useState(null);
  const pending = useRef(null);

  useEffect(() => {
    if (data && savedText === null) {
      setSavedText(data.notes || "");
      setNotes(data.notes || "");
    }
  }, [data, savedText]);

  const dirty = notes !== null && savedText !== null && notes !== savedText;
  pending.current = dirty && !readOnly ? notes : null;

  useEffect(() => {
    onUnsaved?.("rxNotes", dirty);
  }, [dirty, onUnsaved]);
  useEffect(() => () => onUnsaved?.("rxNotes", false), [onUnsaved]);

  const send = (text) =>
    save.mutate(text, {
      onSuccess: () => setSavedText(text),
      onError: (e) =>
        onToast?.(e?.response?.data?.error || "Notes not saved — keep typing to retry"),
    });

  if (flushRef) {
    flushRef.current = () => {
      if (pending.current !== null && !save.isPending) send(pending.current);
    };
  }

  useEffect(() => {
    if (!dirty || readOnly) return undefined;
    const timer = setTimeout(() => send(notes), 800);
    return () => clearTimeout(timer);
  }, [notes, dirty, readOnly]);

  useEffect(
    () => () => {
      if (pending.current !== null) save.mutate(pending.current);
    },
    [],
  );

  const fieldId = `rx-notes-${station}-${visitId}`;
  const status = readOnly
    ? ""
    : save.isPending
      ? "Saving…"
      : dirty
        ? "Unsaved"
        : notes
          ? "Saved"
          : "";

  return (
    <section className="csec" id="s-rx-notes" aria-labelledby={`${fieldId}-title`}>
      <div className="cs-head">
        <h2 id={`${fieldId}-title`}>📝 Notes</h2>
        <span className="cs-sub">free text · printed at the end of the prescription</span>
      </div>

      {isLoading && <div className="cn-empty">Loading notes…</div>}
      {isError && (
        <div className="cn-empty" role="alert">
          Notes could not be loaded.{" "}
          <button type="button" className="btn-sm" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      )}

      {!isLoading && !isError && (
        <>
          <label className="cp-lab" htmlFor={fieldId}>
            Notes for the prescription
          </label>
          <textarea
            id={fieldId}
            className="cp-text"
            rows={4}
            maxLength={4000}
            value={notes ?? ""}
            readOnly={readOnly}
            placeholder="Type anything you want printed at the end of the prescription"
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="cs-sub" aria-live="polite">
            {status}
          </div>
        </>
      )}
    </section>
  );
}
