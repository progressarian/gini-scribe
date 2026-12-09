import { useState } from "react";
import FormField from "../ui/FormField";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";
import {
  useIgnoreAnalyzerCodes,
  useIgnoredCodes,
  useUnignoreAnalyzerCode,
} from "../../queries/hooks/useLabAnalyzers";
import { HOST_CODE_PATTERN } from "../../../shared/labBridge";
import { dateTime, plural } from "./display";

const splitCodes = (text) => [...new Set(text.split(/[\s,]+/).filter(Boolean))];

export default function IgnoredCodes({ model }) {
  const { data: codes = [], isLoading, isError, refetch } = useIgnoredCodes(model.id);
  const ignore = useIgnoreAnalyzerCodes();
  const unignore = useUnignoreAnalyzerCode();
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const typed = splitCodes(text);
  const bad = typed.filter((code) => !HOST_CODE_PATTERN.test(code));

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    if (!typed.length) return setError("Enter at least one code");
    if (bad.length) return setError(`Not a valid code: ${bad.join(", ")}`);
    try {
      const out = await ignore.mutateAsync({
        modelId: model.id,
        hostCodes: typed,
        reason: reason.trim() || null,
      });
      toast(
        `${plural(out.added, "code")} ignored${out.closedUnmatched ? `, ${plural(out.closedUnmatched, "waiting result")} closed` : ""}`,
        "success",
      );
      setText("");
      setReason("");
    } catch (err) {
      setError(errorOf(err, "Could not save. Try again."));
    }
  };

  const stop = async (code) => {
    try {
      await unignore.mutateAsync(code.id);
      toast(`Code ${code.hostCode} is no longer ignored`, "success");
    } catch (err) {
      toast(errorOf(err, "Could not change this code. Try again."), "error");
    }
  };

  return (
    <div className="bill-stack">
      <div className="fset__cardsub">
        Values {model.name} sends that no Scribe test uses (research items, extra parameters). They
        are dropped without review instead of waiting in the unmatched list. A code mapped to a test
        cannot be ignored.
      </div>
      {isLoading ? (
        <div className="fset__cardsub">Loading…</div>
      ) : isError ? (
        <div className="fset__cardsub">
          Could not load the ignored codes.{" "}
          <button
            type="button"
            className="flow-btn flow-btn-ghost flow-btn-mini"
            onClick={() => refetch()}
          >
            Try again
          </button>
        </div>
      ) : codes.length ? (
        <div className="fset__scroll">
          <table className="flow-table" aria-label={`${model.name} ignored codes`}>
            <thead>
              <tr>
                <th>Code</th>
                <th>Why</th>
                <th>Added</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {codes.map((code) => (
                <tr key={code.id}>
                  <td>{code.hostCode}</td>
                  <td>{code.reason || "—"}</td>
                  <td>
                    {dateTime(code.createdAt)}
                    {code.createdBy ? ` · ${code.createdBy}` : ""}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="flow-btn flow-btn-ghost flow-btn-mini"
                      disabled={unignore.isPending}
                      onClick={() => stop(code)}
                    >
                      Stop ignoring
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="fset__cardsub">No codes are ignored for {model.name}.</div>
      )}
      <form
        className="lan-ignore-form"
        onSubmit={submit}
        aria-label={`Ignore codes for ${model.name}`}
      >
        <FormField
          label="Codes to ignore"
          required
          error={error || null}
          hint="Separate several codes with commas or spaces, e.g. IG#, IG%, LWBC"
        >
          <input className="jb-assign" value={text} onChange={(e) => setText(e.target.value)} />
        </FormField>
        <FormField label="Why (optional)">
          <input
            className="jb-assign"
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </FormField>
        <div className="lan-ignore-form__submit">
          <button type="submit" className="flow-btn flow-btn-ghost" disabled={ignore.isPending}>
            {ignore.isPending ? "Saving…" : "Ignore codes"}
          </button>
        </div>
      </form>
    </div>
  );
}
