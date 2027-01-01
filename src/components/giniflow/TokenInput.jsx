import { useEffect, useId, useState } from "react";
import { Siren, X } from "lucide-react";
import Ico from "./Ico";
import { errorOf } from "../billing/format";
import { toast } from "../../stores/uiStore";
import { isEmergencyToken } from "../../../shared/giniflowStatus.js";
import { parseToken } from "../../../shared/giniflowTokens.js";
import "./tokenQueue.css";

export default function TokenInput({ row, setToken, label }) {
  const errorId = useId();
  const saved = row.token == null ? "" : String(row.token);
  const [draft, setDraft] = useState(saved);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!setToken.isPending) setDraft(saved);
  }, [saved, setToken.isPending]);

  const save = (text) => {
    const parsed = parseToken(text);
    if (parsed.error) {
      setError(parsed.error);
      return;
    }
    setError(null);
    if (parsed.token === row.token) {
      setDraft(saved);
      return;
    }
    setToken.mutate(
      { visitId: row.visitId, token: parsed.token },
      {
        onSuccess: () =>
          toast(
            parsed.token == null
              ? `Token cleared for ${row.name}`
              : `Token ${parsed.token} set for ${row.name}`,
          ),
        onError: (e) => {
          setDraft(saved);
          setError(errorOf(e, "The token was not saved. Try again."));
        },
      },
    );
  };

  const note = setToken.isPending
    ? "Saving…"
    : !error && row.tokenShared
      ? "Same token, first come first"
      : "";

  return (
    <div className="tq-token">
      <div className="tq-token__row">
        <div className="tq-token__box">
          <input
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            className="tq-token__input"
            aria-label={label || `Token for ${row.name}, ${row.fileNo || "no UHID"}`}
            aria-invalid={!!error}
            aria-describedby={error ? errorId : undefined}
            value={draft}
            disabled={setToken.isPending}
            onChange={(e) => {
              setDraft(e.target.value);
              if (error) setError(null);
            }}
            onBlur={(e) => save(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                save(e.currentTarget.value);
              }
              if (e.key === "Escape") {
                setDraft(saved);
                setError(null);
              }
            }}
            placeholder="Add"
          />
          {row.token != null && (
            <button
              type="button"
              className="tq-token__clear"
              disabled={setToken.isPending}
              onClick={() => save("")}
              aria-label={`Clear token for ${row.name}`}
              title="Clear token"
            >
              <Ico as={X} size={14} />
            </button>
          )}
        </div>
        {!error && !setToken.isPending && isEmergencyToken(row.token) && (
          <span className="tq-token__emergency">
            <Ico as={Siren} size={12} /> Emergency
          </span>
        )}
      </div>
      {error && (
        <span id={errorId} className="tq-token__error" role="alert">
          {error}
        </span>
      )}
      {note && <span className="tq-token__note">{note}</span>}
    </div>
  );
}
