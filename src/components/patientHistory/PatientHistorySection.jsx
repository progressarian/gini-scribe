import { History } from "lucide-react";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import SectionTitle from "../giniflow/SectionTitle";
import { useEffect, useId, useRef } from "react";
import useAuthStore from "../../stores/authStore";
import { useMoHistory, useSaveMoHistory } from "../../queries/hooks/useMoHistory";
import { draftFrom, isUnsavedHistory, rebaseDraft } from "../../lib/moHistoryDraft";
import { CAPABILITIES, hasCapability } from "../../../shared/permissions.js";
import { MO_HISTORY_MAX } from "../../../shared/moHistory.js";
import "./PatientHistorySection.css";
import TextArea from "../ui/TextArea.jsx";

const TITLE = "Patient history";

const LOOKS = {
  mo: {
    section: "dp-sec",
    title: "dp-sec-title",
    input: "cp-text",
    primary: "st-btn st-btn-tl",
    secondary: "st-btn st-btn-g",
  },
  consult: {
    section: "csec",
    head: "cs-head",
    input: "cp-text",
    primary: "st-btn st-btn-tl",
    secondary: "st-btn st-btn-g",
  },
  visit: {
    section: "sc",
    head: "sch",
    title: "sct",
    body: "scb",
    input: "nf",
    primary: "bx bx-p",
    secondary: "bx",
  },
};

const savedAt = (iso) =>
  new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });

function VersionText({ version }) {
  return (
    <>
      <p className="pat-history__meta">
        Version {version.versionNo} · {savedAt(version.createdAt)}
        {version.authorName ? ` · ${version.authorName}` : ""}
      </p>
      <p className="pat-history__text">{version.body}</p>
    </>
  );
}

function Shell({ look, id, children }) {
  const title =
    look.head === "cs-head" ? (
      <SectionTitle icon={History}>{TITLE}</SectionTitle>
    ) : (
      <h2 className={look.title}>{TITLE}</h2>
    );
  return (
    <section className={`${look.section} pat-history`} id={id}>
      {look.head ? <div className={look.head}>{title}</div> : title}
      {look.body ? <div className={look.body}>{children}</div> : children}
    </section>
  );
}

export default function PatientHistorySection({
  patientId,
  variant = "visit",
  editable = false,
  enabled = true,
  draft = null,
  onDraftChange,
  onSaved,
  autoSaveMs = null,
  id = "s-patient-history",
}) {
  const me = useAuthStore((s) => s.currentDoctor);
  const canRead = hasCapability(me, CAPABILITIES.PATIENT_CHART);
  const canWrite = editable && hasCapability(me, CAPABILITIES.GINIFLOW_STATION_MO);
  const query = useMoHistory(patientId, enabled && canRead);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const save = useSaveMoHistory({
    onSaved: (savedFor, history, { auto }) => {
      if (auto && draftRef.current) {
        onDraftChange?.(savedFor, rebaseDraft(draftRef.current, history?.versions?.[0]));
        return;
      }
      onDraftChange?.(savedFor, null);
      onSaved?.();
    },
  });
  const inputId = useId();
  const look = LOOKS[variant];

  const latestVersion = query.data?.versions?.[0];
  const autoSaveBody = draft?.text.trim() ?? "";
  const canAutoSave =
    !!autoSaveMs &&
    canWrite &&
    !!draft &&
    isUnsavedHistory(draft) &&
    (latestVersion?.id ?? 0) === draft.baseVersionId &&
    autoSaveBody !== (latestVersion?.body ?? "") &&
    !save.isPending &&
    !(save.isError && save.variables?.body === autoSaveBody);
  useEffect(() => {
    if (!canAutoSave) return undefined;
    const timer = setTimeout(
      () =>
        save.mutate({
          patientId,
          body: autoSaveBody,
          baseVersionId: draftRef.current.baseVersionId,
          auto: true,
        }),
      autoSaveMs,
    );
    return () => clearTimeout(timer);
  }, [canAutoSave, autoSaveBody, autoSaveMs, patientId]);

  if (!canRead) return null;

  const { data } = query;
  if (!data) {
    return (
      <Shell look={look} id={id}>
        {query.isError ? (
          <p className="pat-history__note pat-history__note--bad" role="alert">
            Patient history could not be loaded.{" "}
            <button type="button" className={look.secondary} onClick={() => query.refetch()}>
              Try again
            </button>
          </p>
        ) : (
          <LoadingRows label="Loading history…" type="lines" rows={4} />
        )}
      </Shell>
    );
  }

  if (!data.ready) {
    return (
      <Shell look={look} id={id}>
        <p className="pat-history__note">
          Patient history needs a database update first. Ask an administrator to run its migration.
        </p>
      </Shell>
    );
  }

  const [latest, ...earlier] = data.versions;
  const editing = canWrite && !!draft;
  const stale = editing && (latest?.id ?? 0) !== draft.baseVersionId;
  const text = draft?.text.trim() ?? "";
  const unchanged = text === (latest?.body ?? "");
  const change = (next) => onDraftChange(patientId, next);
  const cancel = () => {
    save.reset();
    change(null);
  };
  const submit = (event) => {
    event.preventDefault();
    save.mutate({ patientId, body: text, baseVersionId: draft.baseVersionId });
  };

  return (
    <Shell look={look} id={id}>
      {latest && <VersionText version={latest} />}

      {!latest && !editing && (
        <div className="pat-history__empty">
          <div>
            <p className="pat-history__empty-title">No history recorded yet</p>
            {canWrite && (
              <p className="pat-history__note">
                Add it once and it will show on this patient&apos;s later visits.
              </p>
            )}
          </div>
          {canWrite && (
            <button type="button" className={look.primary} onClick={() => change(draftFrom(null))}>
              Add history
            </button>
          )}
        </div>
      )}

      {editing ? (
        <form className="pat-history__form" onSubmit={submit}>
          <label className="pat-history__label" htmlFor={inputId}>
            History — saving keeps the earlier version
          </label>
          <TextArea
            id={inputId}
            className={`${look.input} pat-history__input`}
            rows={6}
            maxLength={MO_HISTORY_MAX}
            value={draft.text}
            disabled={save.isPending && !save.variables?.auto}
            autoFocus={draft.text === draft.baseText}
            onChange={(e) => change({ ...draft, text: e.target.value })}
          />
          {stale && (
            <p className="pat-history__note pat-history__note--warn" role="alert">
              A newer version was saved while you were typing. It is shown above — copy anything you
              need into your text.{" "}
              <button
                type="button"
                className={look.secondary}
                onClick={() => {
                  save.reset();
                  change(rebaseDraft(draft, latest));
                }}
              >
                I have checked it — save mine as the next version
              </button>
            </p>
          )}
          {save.isError && !stale && (
            <p className="pat-history__note pat-history__note--bad" role="alert">
              {save.error?.response?.data?.error || "History not saved. Please try again."}
            </p>
          )}
          <div className="pat-history__actions">
            <button
              type="submit"
              className={look.primary}
              disabled={save.isPending || stale || !text || unchanged}
            >
              {save.isPending ? "Saving…" : "Save history"}
            </button>
            <button
              type="button"
              className={look.secondary}
              disabled={save.isPending}
              onClick={cancel}
            >
              Cancel
            </button>
            {isUnsavedHistory(draft) && (
              <span className="pat-history__note" role="status">
                Not saved yet
              </span>
            )}
          </div>
        </form>
      ) : (
        canWrite &&
        latest && (
          <div className="pat-history__actions">
            <button
              type="button"
              className={look.secondary}
              onClick={() => change(draftFrom(latest))}
            >
              Edit history
            </button>
          </div>
        )
      )}

      {earlier.length > 0 && (
        <details className="pat-history__earlier">
          <summary>Earlier versions ({earlier.length})</summary>
          <ol className="pat-history__list">
            {earlier.map((version) => (
              <li key={version.id}>
                <VersionText version={version} />
              </li>
            ))}
          </ol>
        </details>
      )}
    </Shell>
  );
}
