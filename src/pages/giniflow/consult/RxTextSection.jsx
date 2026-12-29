import { ClipboardPenLine, NotebookPen, Send } from "lucide-react";
import LoadingRows from "../../../components/giniflow/LoadingRows.jsx";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import { useEffect, useRef, useState } from "react";
import { useRxText, useSaveRxText } from "../../../queries/hooks/useRxText";
import TextArea from "../../../components/ui/TextArea.jsx";
import { doctorLabel } from "../../../../shared/labOnly.js";
import { fmtDate } from "../../../utils/helpers";

const MAX_SHOWN = 8;

const COPY = {
  notes: {
    title: "Notes",
    icon: NotebookPen,
    sub: "free text · printed at the end of the prescription",
    label: "Notes for the prescription",
    placeholder: "Type anything you want printed at the end of the prescription",
  },
  followUp: {
    title: "Follow-up note",
    icon: ClipboardPenLine,
    sub: "stays with the patient · shown on every visit and printed on every prescription",
    label: "Follow-up note for this patient",
    placeholder: "Type what must be remembered at every visit of this patient",
    highlight: true,
  },
  referral: {
    title: "Referral",
    icon: Send,
    sub: "another doctor or hospital · printed on the prescription before the notes",
    label: "Referred to",
    placeholder: "e.g. Dr. Gupta, Cardiology, Fortis Mohali — for chest pain evaluation",
  },
};

const norm = (value) =>
  (value || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const lastLine = (text) => (text || "").split("\n").pop();

export default function RxTextSection({
  visitId,
  field,
  station = "doctor",
  readOnly = false,
  onToast,
  onUnsaved,
  flushRef,
}) {
  const { title, icon, sub, label, placeholder, highlight } = COPY[field];
  const { data, isLoading, isError, refetch } = useRxText(visitId, field, station);
  const save = useSaveRxText(visitId, field, station);
  const [text, setText] = useState(null);
  const [savedText, setSavedText] = useState(null);
  const pending = useRef(null);
  const unsavedKey = `${field}Text`;

  useEffect(() => {
    if (data && savedText === null) {
      setSavedText(data.text || "");
      setText(data.text || "");
    }
  }, [data, savedText]);

  const dirty = text !== null && savedText !== null && text !== savedText;
  pending.current = dirty && !readOnly ? text : null;

  useEffect(() => {
    onUnsaved?.(unsavedKey, dirty);
  }, [dirty, onUnsaved, unsavedKey]);
  useEffect(() => () => onUnsaved?.(unsavedKey, false), [onUnsaved, unsavedKey]);

  const send = (value) =>
    save.mutate(value, {
      onSuccess: () => setSavedText(value),
      onError: (e) =>
        onToast?.(e?.response?.data?.error || `${label} not saved — keep typing to retry`),
    });

  if (flushRef) {
    flushRef.current = () => {
      if (pending.current !== null && !save.isPending) send(pending.current);
    };
  }

  useEffect(() => {
    if (!dirty || readOnly) return undefined;
    const timer = setTimeout(() => send(text), 800);
    return () => clearTimeout(timer);
  }, [text, dirty, readOnly]);

  useEffect(
    () => () => {
      if (pending.current !== null) save.mutate(pending.current);
    },
    [],
  );

  const typed = norm(lastLine(text));
  const words = typed.split(" ").filter(Boolean);
  const matches = words.length
    ? (data?.suggestions || [])
        .filter((line) => norm(line) !== typed && words.every((w) => norm(line).includes(w)))
        .slice(0, MAX_SHOWN)
    : [];

  const pickSuggestion = (line) => {
    const lines = (text || "").split("\n");
    lines[lines.length - 1] = line;
    setText(lines.join("\n"));
  };

  const fieldId = `rx-${field}-${station}-${visitId}`;
  const status = readOnly
    ? ""
    : save.isPending
      ? "Saving…"
      : dirty
        ? "Unsaved"
        : text
          ? "Saved"
          : "";

  return (
    <section
      className={`csec${highlight ? " csec--highlight" : ""}`}
      id={`s-rx-${field}`}
      aria-labelledby={`${fieldId}-title`}
    >
      <div className="cs-head">
        <SectionTitle icon={icon} id={`${fieldId}-title`}>
          {title}
        </SectionTitle>
        <span className="cs-sub">{sub}</span>
      </div>

      {isLoading && <LoadingRows label="Loading the section…" type="lines" rows={3} />}
      {isError && (
        <div className="cn-empty" role="alert">
          This section could not be loaded.{" "}
          <button type="button" className="btn-sm" onClick={() => refetch()}>
            Try again
          </button>
        </div>
      )}

      {!isLoading && !isError && (
        <>
          <label className="cp-lab" htmlFor={fieldId}>
            {label}
          </label>
          <TextArea
            id={fieldId}
            className="cp-text"
            rows={3}
            maxLength={4000}
            value={text ?? ""}
            readOnly={readOnly}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
          />
          {!readOnly && matches.length > 0 && (
            <div className="tst-list" role="group" aria-label={`Suggestions for ${label}`}>
              {matches.map((line) => (
                <button
                  type="button"
                  key={line}
                  className="tst-chip"
                  onClick={() => pickSuggestion(line)}
                >
                  <span className="tst-name">{line}</span>
                </button>
              ))}
            </div>
          )}
          <div className="cs-sub" aria-live="polite">
            {status}
            {highlight && text && data?.updated_at && !dirty && (
              <>
                {status && " · "}Last updated {fmtDate(data.updated_at)}
                {data.updated_by && ` by ${doctorLabel(data.updated_by)}`}
              </>
            )}
          </div>
        </>
      )}
    </section>
  );
}
