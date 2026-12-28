import { ClipboardList, History, MessageCircle, Pencil } from "lucide-react";
import Ico from "../giniflow/Ico";
import React, { useEffect, useState } from "react";
import {
  usePatientSummary,
  useSavePatientSummary,
  useGeneratePatientSummary,
} from "../../queries/hooks/usePatientSummary.js";
import useAuthStore from "../../stores/authStore";
import { toast } from "../../stores/uiStore";
import TextArea from "../ui/TextArea.jsx";

const fmtDateTime = (iso) => {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
};

const fmtDate = (iso) => {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return String(iso);
  }
};

export default function PatientSummarySection({ patientId, appointmentId, visitPayload }) {
  const conName = useAuthStore((s) => s.conName);
  const moName = useAuthStore((s) => s.moName);
  const authorName = conName || moName || "Doctor";

  const q = usePatientSummary(patientId);
  const saveM = useSavePatientSummary(patientId);
  const genM = useGeneratePatientSummary(patientId);

  const allVersions = q.data?.versions || [];
  // When this section is rendered for a specific appointment, scope versions
  // to that appointment so the visit has its own pinned summary. Without an
  // appointment context we show all versions — this also covers
  // manually-saved summaries that have a null appointment_id.
  const versions = appointmentId
    ? allVersions.filter((v) => Number(v.appointment_id) === Number(appointmentId))
    : allVersions;
  const apiCurrent = q.data?.current || null;
  const currentMatchesScope =
    apiCurrent && (!appointmentId || Number(apiCurrent.appointment_id) === Number(appointmentId));
  const current = currentMatchesScope ? apiCurrent : versions[0] || null;
  // Summaries pinned to *other* appointments — surfaced via "Previous visits" toggle
  // when the current visit has no summary yet.
  const previousVersions = appointmentId
    ? allVersions.filter((v) => Number(v.appointment_id) !== Number(appointmentId))
    : [];
  const [showPrevious, setShowPrevious] = useState(false);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    if (editing) setDraft(current?.content || "");
  }, [editing, current]);

  if (!patientId) return null;

  const onGenerate = async () => {
    if (!visitPayload) {
      toast("Visit data not loaded yet — try again in a moment", "error");
      return;
    }
    try {
      await genM.mutateAsync({ ...visitPayload, appointment_id: appointmentId });
      toast("Patient summary generated", "success");
    } catch (err) {
      toast(`AI generation failed: ${err.message}`, "error");
    }
  };

  const onSave = async () => {
    const text = (draft || "").trim();
    if (!text) return;
    if (current && text === current.content) {
      setEditing(false);
      return;
    }
    await saveM.mutateAsync({
      content: text,
      change_note: "Manual edit",
      appointment_id: appointmentId || null,
      author_name: authorName,
    });
    setEditing(false);
  };

  return (
    <div
      id="summary-patient"
      style={{
        background: "#fff",
        border: "1px solid var(--border)",
        borderRadius: 10,
        padding: 14,
        marginBottom: 14,
        boxShadow: "0 1px 3px rgba(0,0,0,.05)",
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 10,
          flexWrap: "wrap",
          gap: 8,
          rowGap: 6,
        }}
      >
        <div style={{ minWidth: 0, lineHeight: 1.25 }}>
          <div
            style={{
              fontWeight: 700,
              fontSize: 14,
              color: "var(--text)",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              flexWrap: "wrap",
            }}
          >
            <span>
              <Ico as={MessageCircle} size={14} /> Patient Summary
            </span>
            <span
              title="This is what prints on the prescription — written for the patient in plain language"
              style={{
                fontSize: 11,
                fontWeight: 800,
                letterSpacing: ".06em",
                textTransform: "uppercase",
                color: "var(--primary)",
                background: "var(--pri-lt)",
                padding: "1px 6px",
                borderRadius: 4,
                whiteSpace: "nowrap",
              }}
            >
              Prints on Rx
            </span>
          </div>
          <div style={{ fontSize: 11, color: "var(--t3)", marginTop: 2, lineHeight: 1.3 }}>
            {current
              ? `v${current.version} · ${fmtDateTime(current.created_at)}${
                  current.author_name ? ` · ${current.author_name}` : ""
                }`
              : "No patient summary for this visit yet — click Generate"}
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {previousVersions.length > 0 && (
            <button
              onClick={() => setShowPrevious((v) => !v)}
              title="Show summaries from earlier visits"
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid var(--border2)",
                background: showPrevious ? "var(--pri-lt)" : "#fff",
                fontSize: 11,
                fontWeight: 600,
                cursor: "pointer",
                color: "var(--t2)",
              }}
            >
              <Ico as={ClipboardList} size={14} /> Previous visits ({previousVersions.length})
            </button>
          )}
          {versions.length > 1 && (
            <button
              onClick={() => setShowHistory((v) => !v)}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid var(--border2)",
                background: showHistory ? "var(--pri-lt)" : "#fff",
                fontSize: 11,
                fontWeight: 600,
                cursor: "pointer",
                color: "var(--t2)",
              }}
            >
              <Ico as={History} size={14} /> History ({versions.length})
            </button>
          )}
          {!editing && (
            <button
              onClick={onGenerate}
              disabled={genM.isPending}
              title="Generate (or update) the patient-facing summary using AI"
              style={{
                padding: "6px 14px",
                borderRadius: 6,
                border: "1px solid var(--primary)",
                background: genM.isPending ? "var(--t3)" : "var(--primary)",
                color: "#fff",
                fontSize: 11,
                fontWeight: 700,
                cursor: genM.isPending ? "wait" : "pointer",
              }}
            >
              {genM.isPending ? "Generating…" : current ? "Update with AI" : "Generate"}
            </button>
          )}
          {!editing && current && (
            <button
              onClick={() => setEditing(true)}
              style={{
                padding: "6px 14px",
                borderRadius: 6,
                border: "1px solid var(--primary)",
                background: "#fff",
                color: "var(--primary)",
                fontSize: 11,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <Ico as={Pencil} size={14} /> Edit
            </button>
          )}
        </div>
      </div>

      {q.isError && (
        <div
          style={{
            background: "var(--red-lt)",
            border: "1px solid var(--red-bd)",
            color: "var(--red)",
            padding: 8,
            borderRadius: 6,
            fontSize: 12,
            marginBottom: 8,
          }}
        >
          {q.error?.message || "Failed to load patient summary"}
        </div>
      )}

      {editing ? (
        <div>
          <TextArea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={6}
            placeholder="Write the patient-facing summary — plain, simple, in the patient's language…"
            style={{
              width: "100%",
              padding: 10,
              borderRadius: 6,
              border: "1px solid var(--border2)",
              fontSize: 13,
              fontFamily: "inherit",
              lineHeight: 1.5,
              resize: "vertical",
              boxSizing: "border-box",
            }}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button
              onClick={onSave}
              disabled={saveM.isPending || !(draft || "").trim()}
              style={{
                padding: "7px 16px",
                borderRadius: 6,
                border: "none",
                background:
                  saveM.isPending || !(draft || "").trim() ? "var(--t3)" : "var(--primary)",
                color: "#fff",
                fontSize: 12,
                fontWeight: 700,
                cursor: saveM.isPending ? "wait" : "pointer",
              }}
            >
              {saveM.isPending
                ? "Saving…"
                : current
                  ? `Save as v${(current.version || 0) + 1}`
                  : "Save v1"}
            </button>
            <button
              onClick={() => {
                setEditing(false);
                setDraft("");
              }}
              disabled={saveM.isPending}
              style={{
                padding: "7px 14px",
                borderRadius: 6,
                border: "1px solid var(--border2)",
                background: "#fff",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
                color: "var(--t2)",
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : current ? (
        <div
          style={{
            background: "var(--bg)",
            padding: 10,
            borderRadius: 6,
            border: "1px solid var(--border)",
          }}
        >
          <div
            style={{
              whiteSpace: "pre-wrap",
              fontSize: 13,
              color: "var(--text)",
              lineHeight: 1.6,
            }}
          >
            {current.content}
          </div>
        </div>
      ) : (
        <div
          style={{
            fontSize: 13,
            color: "var(--t3)",
            fontStyle: "italic",
            padding: "8px 10px",
            background: "var(--bg)",
            border: "1px dashed var(--border)",
            borderRadius: 6,
          }}
        >
          No patient summary yet. Click "Generate" to create one — it will print on the
          prescription.
        </div>
      )}

      {showPrevious && previousVersions.length > 0 && (
        <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 12, color: "var(--t2)", marginBottom: 8 }}>
            Summaries from previous visits
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {previousVersions.map((v) => (
              <div
                key={v.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "#fff",
                  padding: "8px 10px",
                }}
              >
                <div style={{ fontSize: 11, color: "var(--t3)", marginBottom: 4 }}>
                  {fmtDate(v.appointment_date || v.created_at)}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text)",
                    whiteSpace: "pre-wrap",
                    lineHeight: 1.55,
                  }}
                >
                  {v.content}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showHistory && versions.length > 1 && (
        <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          <div style={{ fontWeight: 700, fontSize: 12, color: "var(--t2)", marginBottom: 8 }}>
            Earlier versions
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {versions.slice(1).map((v) => (
              <div
                key={v.id}
                style={{
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  background: "#fff",
                  padding: "8px 10px",
                }}
              >
                <div style={{ fontSize: 11, color: "var(--t3)", marginBottom: 4 }}>
                  v{v.version} · {fmtDateTime(v.created_at)}
                  {v.author_name ? ` · ${v.author_name}` : ""}
                  {v.source ? ` · ${v.source}` : ""}
                </div>
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text)",
                    whiteSpace: "pre-wrap",
                    lineHeight: 1.55,
                  }}
                >
                  {v.content}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
