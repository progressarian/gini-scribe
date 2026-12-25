import { ChevronDown, ChevronUp, Pencil, Trash2, X } from "lucide-react";
import Ico from "../giniflow/Ico";
import { countOf } from "../giniflow/lab/labDisplay";
import { splitKeywords } from "./orderDraft";
import TextArea from "../ui/TextArea.jsx";

export default function OrderRow({
  row,
  position,
  kind,
  editing,
  error,
  moveLocked,
  canUp,
  canDown,
  onMove,
  onToggleEdit,
  onChange,
  onRemove,
  keywordsNote,
  keywordsLocked = false,
  children,
}) {
  const name = row.label.trim() || `Unnamed ${kind}`;
  const keywords = splitKeywords(row.keywords);
  const errorId = `${row.key}-err`;
  const editorId = `${row.key}-editor`;
  const moveTitle = moveLocked ? "Clear the search to change the order" : undefined;

  return (
    <li className="pt-card lab-pt is-static mord__row">
      <span className="pc-av mord__pos">
        <span className="lab-sr">Position </span>
        {position}
      </span>
      <div className="pc-body mord__body">
        <div className="pc-name">
          {name}
          {keywords.length > 0 && (
            <span className="badge mord__kwCount">{countOf(keywords.length, "keyword")}</span>
          )}
          {!row.id && <span className="badge mord__new">Not saved yet</span>}
        </div>
        {!editing && (
          <p className="mord__summary">
            {keywords.length ? keywords.join(", ") : keywordsNote || "No keywords added"}
          </p>
        )}
        {editing && (
          <div className="mord__fields" id={editorId}>
            <div className="mord__field">
              <label className="rxf__label" htmlFor={`${row.key}-name`}>
                Name
              </label>
              <input
                id={`${row.key}-name`}
                className="rxf__input"
                value={row.label}
                maxLength={80}
                autoFocus={!row.id && !row.label}
                aria-invalid={!!error}
                aria-describedby={error ? errorId : undefined}
                onChange={(e) => onChange({ label: e.target.value })}
              />
              {error && (
                <span className="mord__error" id={errorId}>
                  {error}
                </span>
              )}
            </div>
            {children}
            <label className="mord__field mord__field--wide">
              <span className="rxf__label">Keywords (comma separated)</span>
              <TextArea
                className="rxf__input mord__keywords"
                value={row.keywords}
                rows={3}
                placeholder={keywordsNote}
                disabled={keywordsLocked}
                onChange={(e) => onChange({ keywords: e.target.value })}
              />
            </label>
          </div>
        )}
      </div>
      <div className="mord__acts">
        <button
          type="button"
          className="st-btn st-btn-g mord__icon"
          aria-label={`Move ${name} up`}
          title={moveTitle || "Move up"}
          disabled={moveLocked || !canUp}
          onClick={() => onMove("up")}
        >
          <Ico as={ChevronUp} size={15} />
        </button>
        <button
          type="button"
          className="st-btn st-btn-g mord__icon"
          aria-label={`Move ${name} down`}
          title={moveTitle || "Move down"}
          disabled={moveLocked || !canDown}
          onClick={() => onMove("down")}
        >
          <Ico as={ChevronDown} size={15} />
        </button>
        <button
          type="button"
          className="st-btn st-btn-blu"
          aria-label={`${editing ? "Close" : "Edit"} ${name}`}
          aria-expanded={editing}
          aria-controls={editing ? editorId : undefined}
          disabled={!!error}
          onClick={onToggleEdit}
        >
          <Ico as={editing ? X : Pencil} size={13} />
          {editing ? "Close" : "Edit"}
        </button>
        {onRemove && (
          <button
            type="button"
            className="st-btn st-btn-g mord__icon mord__remove"
            aria-label={`Remove ${name}`}
            title="Remove"
            onClick={onRemove}
          >
            <Ico as={Trash2} />
          </button>
        )}
      </div>
    </li>
  );
}
