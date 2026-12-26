import { ChevronDown, ChevronUp, GripVertical, Table2, X } from "lucide-react";
import LoadingRows from "../../../components/giniflow/LoadingRows";
import Ico from "../../../components/giniflow/Ico";
import SectionTitle from "../../../components/giniflow/SectionTitle";
import StationSelect from "../../../components/giniflow/StationSelect";
import Checkbox from "../../../components/ui/Checkbox";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  useRxParameters,
  useSaveRxParameterOrder,
  useSaveRxParameters,
} from "../../../queries/hooks/useRxParameters";
import useSortableRows from "../../../hooks/useSortableRows";
import { HOMA_FORMULAS, homaFor } from "../../../../shared/homa.js";
import "./rxParameters.css";

const shortDate = (ymd) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  });

const keyFor = (label) =>
  `c-${String(label)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 30)}`;

const fromServer = (data) =>
  (data?.rows || []).map((r) => ({
    key: r.key,
    label: r.label,
    unit: r.unit,
    custom: r.custom,
    carried: r.carried,
    core: r.core,
    history: r.values.slice(0, -1),
    calculated: (r.calculated || []).slice(0, -1),
    today: r.edited ? (r.values.at(-1) ?? "") : (r.measuredToday ?? ""),
    measuredToday: r.measuredToday ?? "",
    labToday: r.calculatedToday ? "" : (r.measuredToday ?? ""),
    edited: r.edited,
    show: r.show,
  }));

const withHoma = (rows) => {
  const todayOf = (key) => rows.find((r) => r.key === key)?.today;
  return rows.map((r) => {
    if (!HOMA_FORMULAS[r.key]) return r;
    const calc = r.labToday ? null : homaFor(r.key, todayOf);
    const measuredToday = r.labToday || calc || "";
    const manual = r.edited && String(r.today ?? "").trim() !== "";
    return {
      ...r,
      measuredToday,
      today: r.edited ? r.today : measuredToday,
      calculatedToday: !manual && !!calc,
      fallback: r.edited && !manual ? measuredToday : "",
    };
  });
};

const toOverrides = (rows, removed) => [
  ...rows.map((r) => ({
    key: r.key,
    ...(r.custom ? { custom: true, label: r.label, unit: r.unit || "" } : {}),
    ...(r.edited ? { value: String(r.today ?? "").trim() || null } : {}),
    ...(r.show ? { show: true } : {}),
  })),
  ...removed.map((key) => ({ key, removed: true })),
];

export default function RxParameterSection({
  visitId,
  readOnly,
  onToast,
  onUnsaved,
  onPendingSave,
  station = "doctor",
}) {
  const { data, isLoading, isError, refetch } = useRxParameters(visitId, station);
  const save = useSaveRxParameters(visitId, station);
  const saveOrder = useSaveRxParameterOrder(visitId, station);
  const [rows, setRows] = useState([]);
  const [removed, setRemoved] = useState([]);
  const [dirty, setDirty] = useState(false);
  const [adding, setAdding] = useState("");
  const [custom, setCustom] = useState({ label: "", unit: "", value: "" });
  const [showAll, setShowAll] = useState(false);
  const [editing, setEditing] = useState(false);
  const pickId = useId();
  const locked = readOnly || data?.locked;

  useEffect(() => {
    if (station === "mo") refetch();
  }, [readOnly, station, refetch]);

  useEffect(() => {
    if (!data || dirty) return;
    setRows(withHoma(fromServer(data)));
    setRemoved((data.removed || []).map((r) => r.key));
  }, [data, dirty]);

  const { mutateAsync } = save;
  const latest = useRef(null);
  latest.current = { rows, removed };
  const saveNow = useCallback(async () => {
    await mutateAsync(toOverrides(rows, removed));
    if (latest.current.rows === rows && latest.current.removed === removed) setDirty(false);
  }, [mutateAsync, rows, removed]);

  useEffect(() => {
    if (!onPendingSave) return undefined;
    onPendingSave(dirty && !locked ? { run: saveNow } : null);
    return () => onPendingSave(null);
  }, [onPendingSave, dirty, locked, saveNow]);

  const touch = (next) => {
    setRows(withHoma(next));
    setDirty(true);
    onUnsaved?.();
  };

  const addable = useMemo(() => {
    const present = new Set(rows.map((r) => r.key));
    return (data?.catalog || []).filter((c) => !present.has(c.key));
  }, [data, rows]);

  const setToday = (key, value) =>
    touch(rows.map((r) => (r.key === key ? { ...r, today: value, edited: true } : r)));
  const resetToday = (key) =>
    touch(rows.map((r) => (r.key === key ? { ...r, today: r.measuredToday, edited: false } : r)));
  const reorder = (keys, onSuccess) => {
    const before = rows;
    const at = new Map(keys.map((k, i) => [k, i]));
    if (keys.length) setRows([...rows].sort((a, b) => at.get(a.key) - at.get(b.key)));
    saveOrder.mutate(keys, {
      onSuccess,
      onError: (e) => {
        setRows(before);
        onToast?.(e?.response?.data?.error || "Could not save the row order.");
      },
    });
  };
  const moveTo = (key, toKey) => {
    const keys = rows.map((r) => r.key);
    const from = keys.indexOf(key);
    const to = keys.indexOf(toKey);
    if (from < 0 || to < 0 || from === to) return;
    keys.splice(to, 0, ...keys.splice(from, 1));
    reorder(keys);
  };
  const resetOrder = () => reorder([], () => onToast?.("Rows put back in the standard order."));
  const remove = (key) => {
    const row = rows.find((r) => r.key === key);
    if (!row?.custom || row.carried) setRemoved((list) => [...new Set([...list, key])]);
    touch(rows.filter((r) => r.key !== key));
  };
  const toggleShow = (key) => touch(rows.map((r) => (r.key === key ? { ...r, show: !r.show } : r)));

  const addFromList = () => {
    const item = (data?.catalog || []).find((c) => c.key === adding);
    if (!item) return;
    setRemoved((list) => list.filter((k) => k !== item.key));
    const cols = (data?.columns || []).length - 1;
    touch([
      ...rows,
      {
        ...item,
        custom: false,
        history: Array(cols).fill(null),
        today: "",
        measuredToday: "",
        edited: false,
        show: true,
      },
    ]);
    setAdding("");
  };

  const addCustom = (e) => {
    e.preventDefault();
    const label = custom.label.trim();
    if (!label) return;
    const key = keyFor(label);
    if (rows.some((r) => r.key === key)) {
      onToast?.(`"${label}" is already in the table.`);
      return;
    }
    setRemoved((list) => list.filter((k) => k !== key));
    const cols = (data?.columns || []).length - 1;
    touch([
      ...rows,
      {
        key,
        label,
        unit: custom.unit.trim(),
        custom: true,
        history: Array(cols).fill(null),
        today: custom.value.trim(),
        measuredToday: "",
        edited: !!custom.value.trim(),
        show: true,
      },
    ]);
    setCustom({ label: "", unit: "", value: "" });
  };

  const submit = async () => {
    try {
      await saveNow();
      onToast?.("Parameter table saved — it will print on this prescription.");
    } catch (e) {
      onToast?.(e?.response?.data?.error || "Could not save the parameter table.");
    }
  };

  const discard = () => {
    setDirty(false);
    setRows(withHoma(fromServer(data)));
    setRemoved((data?.removed || []).map((r) => r.key));
  };

  const columns = data?.columns || [];
  const hasValue = (r) => [...r.history, r.today, r.fallback].some((v) => v != null && v !== "");
  const isListed = (r) => hasValue(r) || r.show || r.custom || r.core;
  const filledCount = rows.filter(isListed).length;
  const emptyCount = rows.length - filledCount;
  const listAll = showAll || (editing && !locked);
  const shown = listAll ? rows : rows.filter(isListed);
  const canEdit = editing && !locked;
  const canReorder = !readOnly && shown.length > 1;
  const sortable = useSortableRows(
    shown.map((r) => r.key),
    (key, toKey) => moveTo(key, toKey),
    canReorder && !saveOrder.isPending,
  );

  return (
    <section className="csec" id="s-rx-parameters" aria-labelledby="rx-params-title">
      <div className="cs-head">
        <SectionTitle icon={Table2} id="rx-params-title">
          Vitals &amp; biomarkers table
        </SectionTitle>
        <span className="cs-sub">
          prints after Clinical history · last {Math.max(columns.length - 1, 0)} dates with readings
          + today
          {data?.updatedBy && !dirty ? ` · edited by ${data.updatedBy}` : ""}
        </span>
        <div className="cs-head-r">
          {data?.orderManual && <span className="badge b-ink">Custom order</span>}
          {data?.orderManual && !readOnly && (
            <button
              type="button"
              className="btn-sm"
              disabled={saveOrder.isPending}
              title="Put the rows back in the order set in Settings for this patient"
              onClick={resetOrder}
            >
              {saveOrder.isPending ? "Sorting…" : "↺ Standard order"}
            </button>
          )}
          {!locked && (
            <button
              type="button"
              className={canEdit ? "btn-sm on" : "btn-sm"}
              aria-pressed={canEdit}
              onClick={() => setEditing((v) => !v)}
            >
              {canEdit ? "Done editing" : "Edit rows"}
            </button>
          )}
          {dirty && (
            <button type="button" className="btn-sm" onClick={discard} disabled={save.isPending}>
              Discard
            </button>
          )}
          <button
            type="button"
            className={dirty ? "btn-sm on" : "btn-sm"}
            disabled={locked || !dirty || save.isPending}
            onClick={submit}
          >
            {save.isPending ? "Saving…" : dirty ? "Save table" : "Saved"}
          </button>
        </div>
      </div>

      {data?.locked && (
        <p className="cn-empty">
          {data.lockedReason === "not_with_chief"
            ? "The patient has moved on from the Chief Endocrinologist — the consultant edits this table now."
            : "This prescription is finalized. Use Re-issue to change the table."}
        </p>
      )}

      {isLoading ? (
        <LoadingRows label="Loading the parameters…" type="table" rows={5} />
      ) : isError ? (
        <p className="cn-empty" role="alert">
          Couldn&apos;t load the parameter table.{" "}
          <button type="button" className="btn-sm" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <>
          <div className="ltablewrap">
            <table className="ltable rxp-table">
              <thead>
                <tr>
                  <th scope="col">Parameter</th>
                  {columns.map((c) => (
                    <th key={c.date} scope="col" className={c.today ? "rxp-today" : ""}>
                      {c.today ? `Today (${shortDate(c.date)})` : shortDate(c.date)}
                    </th>
                  ))}
                  {canEdit && (
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, si) => {
                  const empty = !hasValue(r);
                  const sortState = sortable.rowState(si);
                  return (
                    <tr
                      key={r.key}
                      data-key={r.key}
                      ref={sortable.rowRef(r.key)}
                      style={sortState.style}
                      className={`${canReorder && !saveOrder.isPending ? "rxp-draggable" : ""}${
                        sortable.sorting ? " rxp-sorting" : ""
                      }${sortState.pressed || sortState.lifted ? " rxp-lifted" : ""}`}
                      title={canReorder ? "Drag to reorder" : undefined}
                      onPointerDown={sortable.onPointerDown(r.key)}
                    >
                      <th scope="row">
                        {canReorder && (
                          <span className="rxp-order">
                            <span
                              className={`rx-grip${saveOrder.isPending ? " is-busy" : ""}`}
                              aria-hidden="true"
                            >
                              <Ico as={GripVertical} size={14} />
                            </span>
                            <span className="rx-move">
                              <button
                                type="button"
                                aria-label={`Move ${r.label} up`}
                                title="Move up"
                                disabled={si === 0 || saveOrder.isPending}
                                onClick={() => moveTo(r.key, shown[si - 1].key)}
                              >
                                <Ico as={ChevronUp} size={12} />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move ${r.label} down`}
                                title="Move down"
                                disabled={si === shown.length - 1 || saveOrder.isPending}
                                onClick={() => moveTo(r.key, shown[si + 1].key)}
                              >
                                <Ico as={ChevronDown} size={12} />
                              </button>
                            </span>
                          </span>
                        )}
                        {r.label}
                        {r.unit ? <span className="lt-ref"> ({r.unit})</span> : null}
                        {r.custom ? <span className="lt-ref"> · added</span> : null}
                      </th>
                      {r.history.map((v, ci) => (
                        <td key={columns[ci]?.date || ci} className={v == null ? "cn-empty" : ""}>
                          {v ?? "—"}
                          {r.calculated?.[ci] ? <span className="lt-ref"> calc.</span> : null}
                        </td>
                      ))}
                      <td className="rxp-today">
                        <input
                          className="cp-inp rxp-inp"
                          value={r.today ?? ""}
                          placeholder={r.fallback || undefined}
                          maxLength={40}
                          disabled={locked}
                          aria-label={`Today's ${r.label}`}
                          onChange={(e) => setToday(r.key, e.target.value)}
                        />
                        {r.calculatedToday && (
                          <span className="lt-ref" title="Calculated from fasting insulin and FPG">
                            calc.
                          </span>
                        )}
                        {r.edited && r.measuredToday !== "" && r.today !== r.measuredToday && (
                          <button
                            type="button"
                            className="btn-sm"
                            disabled={locked}
                            title={`Measured today: ${r.measuredToday}`}
                            onClick={() => resetToday(r.key)}
                          >
                            Use {r.measuredToday}
                          </button>
                        )}
                      </td>
                      {canEdit && (
                        <td className="rxp-acts">
                          {empty && !r.core && (
                            <label className="lt-ref">
                              <Checkbox
                                checked={!!r.show}
                                disabled={locked}
                                onChange={() => toggleShow(r.key)}
                              />{" "}
                              print empty
                            </label>
                          )}
                          <button
                            type="button"
                            className="btn-sm"
                            aria-label={`Remove ${r.label}`}
                            disabled={locked}
                            onClick={() => remove(r.key)}
                          >
                            <Ico as={X} size={14} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {!canEdit && emptyCount > 0 && (
            <details
              className="rxp-more-wrap"
              open={showAll}
              onToggle={(e) => setShowAll(e.currentTarget.open)}
            >
              <summary className="rxp-more">
                <Ico as={showAll ? ChevronUp : ChevronDown} size={13} />{" "}
                {showAll
                  ? `Show only filled rows (${filledCount})`
                  : `Show all ${rows.length} parameters (${emptyCount} empty)`}
              </summary>
            </details>
          )}

          {canEdit && (
            <div className="rxp-add">
              <label htmlFor={pickId} id={`${pickId}-label`} className="lt-ref">
                Add from list
              </label>
              <StationSelect
                id={pickId}
                className="st-dd--param"
                value={adding}
                placeholder="Choose a parameter…"
                options={addable.map((c) => ({
                  value: c.key,
                  label: c.unit ? `${c.label} (${c.unit})` : c.label,
                }))}
                onChange={setAdding}
              />
              <button type="button" className="btn-sm" disabled={!adding} onClick={addFromList}>
                Add
              </button>
              <form className="rxp-custom" onSubmit={addCustom}>
                <input
                  className="cp-inp"
                  placeholder="New parameter name"
                  aria-label="New parameter name"
                  maxLength={60}
                  value={custom.label}
                  onChange={(e) => setCustom({ ...custom, label: e.target.value })}
                />
                <input
                  className="cp-inp rxp-unit"
                  placeholder="Unit"
                  aria-label="New parameter unit"
                  maxLength={20}
                  value={custom.unit}
                  onChange={(e) => setCustom({ ...custom, unit: e.target.value })}
                />
                <input
                  className="cp-inp rxp-inp"
                  placeholder="Today's value"
                  aria-label="New parameter value"
                  maxLength={40}
                  value={custom.value}
                  onChange={(e) => setCustom({ ...custom, value: e.target.value })}
                />
                <button type="submit" className="btn-sm" disabled={!custom.label.trim()}>
                  Add new
                </button>
              </form>
            </div>
          )}
        </>
      )}
    </section>
  );
}
