import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, Lock, RotateCcw, X } from "lucide-react";
import Ico from "../../../components/giniflow/Ico";
import { COLUMN_ICONS } from "./columnIcons";
import { CATEGORY_META, consultStarted } from "../../../../shared/giniflowStatus";
import { useConsultFee } from "../../../queries/hooks/useGiniflowTriage";
import { consultFeeText } from "../../../lib/consultFeeText";
import { doctorLabel } from "../../../../shared/labOnly.js";

// The coordinator's one dialog: which column this patient belongs in, and who
// is going to work them. Both in one place because they are one decision — the
// category IS the answer to "does the doctor need to see them" (§4.2).
//
// An override is stamped as the coordinator's and survives every later run of
// the auto engine, so the dialog says so out loud and offers the way back:
// "Hand back to auto" clears the source and lets the sweep re-decide.

const initials = (name = "") =>
  name
    .replace(/^Dr\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");

export const rxMosForDoctor = (staff, doctorId) =>
  (staff || [])
    .filter((p) => String(p.role || "").toLowerCase() === "rx_mo")
    .sort(
      (a, b) =>
        Number(!!doctorId && b.assistsDoctorId === doctorId) -
        Number(!!doctorId && a.assistsDoctorId === doctorId),
    );

const byLoadThenName = (a, b) =>
  b.assignedToday - a.assignedToday || a.shortName.localeCompare(b.shortName);

function StaffPicker({ label, people, value, open, onOpen, onClose, onPick, disabled, chiefTag }) {
  const [q, setQ] = useState("");
  const chosen = people.find((p) => p.id === value) || null;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return people
      .filter(
        (p) =>
          !needle ||
          p.shortName.toLowerCase().includes(needle) ||
          String(p.name || "")
            .toLowerCase()
            .includes(needle) ||
          String(p.specialty || "")
            .toLowerCase()
            .includes(needle),
      )
      .sort(byLoadThenName);
  }, [people, q]);

  const pick = (id) => {
    onPick(id);
    setQ("");
    onClose();
  };

  return (
    <div className="tri-sp">
      <p className="tri-label">{label}</p>
      <button
        type="button"
        className={`tri-sp__btn${chosen ? " set" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? onClose() : onOpen())}
      >
        <span className="tri-av">{chosen ? initials(chosen.shortName) : "—"}</span>
        <span className="tri-who">
          <span className="tri-who__name">
            {chosen ? chosen.shortName : "Not assigned"}
            {chosen && chiefTag && chosen.isChief ? " · chief" : ""}
          </span>
          {chosen && (
            <span className="tri-who__detail">
              {chosen.specialty || chosen.role || "clinician"} · {chosen.assignedToday} today
            </span>
          )}
        </span>
        <span className="tri-sp__caret">
          <Ico as={disabled ? Lock : open ? ChevronUp : ChevronDown} size={14} />
        </span>
      </button>
      {open && (
        <div className="tri-sp__panel">
          <input
            type="search"
            className="tri-sp__search"
            placeholder="Search by name or specialty"
            aria-label={`Search ${label}`}
            value={q}
            autoFocus
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown[0]) {
                e.preventDefault();
                pick(shown[0].id);
              }
            }}
          />
          <div className="tri-sp__list" role="listbox" aria-label={label}>
            {value && (
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="tri-sp__opt clear"
                onClick={() => pick(null)}
              >
                <Ico as={X} size={13} /> Remove {chosen?.shortName || "assignment"}
              </button>
            )}
            {shown.map((p) => (
              <button
                type="button"
                role="option"
                aria-selected={p.id === value}
                key={p.id}
                className={`tri-sp__opt${p.id === value ? " sel" : ""}`}
                onClick={() => pick(p.id)}
              >
                <span className="tri-sp__name">
                  {p.shortName}
                  {chiefTag && p.isChief ? " · chief" : ""}
                </span>
                <span className="tri-sp__meta">{p.specialty || p.role || ""}</span>
                <span className={`tri-sp__load${p.assignedToday ? " busy" : ""}`}>
                  {p.assignedToday} today
                </span>
              </button>
            ))}
            {shown.length === 0 && <p className="tri-sp__empty">No doctor matches “{q}”.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

export function RxMoChips({ people, value, onPick, disabled }) {
  const row = useRef(null);
  useEffect(() => {
    const chosen = row.current?.querySelector('[aria-pressed="true"]');
    if (chosen) row.current.scrollLeft = chosen.offsetLeft - row.current.offsetLeft;
  }, [value]);
  return (
    <div ref={row} className="tri-rxmo-chips" role="group" aria-label="MO writing the prescription">
      {people.map((p) => (
        <button
          type="button"
          key={p.id}
          className={`tri-rxmo-chip${p.id === value ? " sel" : ""}`}
          aria-pressed={p.id === value}
          disabled={disabled}
          title={
            p.id === value ? `Remove ${p.shortName}` : `${p.shortName} writes the prescription`
          }
          onClick={() => onPick(p.id === value ? null : p.id)}
        >
          {p.id === value && <Ico as={Check} size={12} />}
          {p.shortName.replace(/^Dr\.?\s+/i, "")}
          <span className="tri-rxmo-chip__n">{p.assignedToday}</span>
        </button>
      ))}
    </div>
  );
}

export default function AssignMenu({ card, staff, saving, onClose, onSave, onReset }) {
  const [category, setCategory] = useState(card.category);
  const [sdId, setSdId] = useState(card.assignment.sdId);
  const [doctorId, setDoctorId] = useState(card.assignment.doctorId);
  const [rxMoId, setRxMoId] = useState(card.assignment.rxMoId ?? null);
  const [openPicker, setOpenPicker] = useState(null);
  const isRxMo = (p) => String(p.role || "").toLowerCase() === "rx_mo";
  const clinicians = (staff || []).filter((p) => !isRxMo(p));
  const consultants = clinicians.filter(
    (p) => p.isChief || String(p.role || "").toLowerCase() !== "mo",
  );
  const rxMos = rxMosForDoctor(staff, doctorId);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape") return;
      if (openPicker) setOpenPicker(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, openPicker]);

  const dirty =
    category !== card.category ||
    sdId !== card.assignment.sdId ||
    doctorId !== card.assignment.doctorId ||
    rxMoId !== (card.assignment.rxMoId ?? null);

  const consultLocked = consultStarted(card.status);
  const changingDoctor = Boolean(doctorId) && doctorId !== card.assignment.doctorId;
  const fee = useConsultFee(card.visitId, doctorId, changingDoctor);
  const chosenName =
    (staff || []).find((p) => p.id === doctorId)?.shortName || "The new consultant";

  return (
    <div className="tmodal open" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className="tbox tri-assign-box"
        role="dialog"
        aria-modal="true"
        aria-label={`Triage ${card.name}`}
      >
        <div className="tb-hd">
          <span className="tri-av" aria-hidden="true">
            {initials(card.name)}
          </span>
          <div>
            <div className="tb-name">{card.name}</div>
            <div className="tb-meta">
              {card.age ?? "—"}
              {(card.sex || "")[0] || ""} · {card.fileNo} ·{" "}
              {card.isNewPatient ? "first visit" : `visit ${card.visitNumber}`} ·{" "}
              {card.slot || "no slot"}
            </div>
          </div>
          <button type="button" className="tb-cls" onClick={onClose} aria-label="Close">
            <Ico as={X} size={16} />
          </button>
        </div>

        <div className="tb-body">
          <p className="tri-label">Category</p>
          <div className="tri-cats">
            {Object.entries(CATEGORY_META).map(([key, meta]) => (
              <button
                type="button"
                key={key}
                className={`tri-cat${category === key ? " sel" : ""}`}
                data-tone={meta.tone}
                aria-pressed={category === key}
                onClick={() => setCategory(key)}
              >
                <Ico as={COLUMN_ICONS[key]} size={15} />
                <span>
                  {meta.short}
                  <small>{meta.lead}</small>
                </span>
              </button>
            ))}
          </div>
          <p className="tri-dlg-note">
            {card.categorySource === "coordinator"
              ? `Set by hand${card.categorySetBy ? ` — ${card.categorySetBy}` : ""}. The automatic sweep leaves it alone.`
              : "Set automatically from HbA1c. Changing it here makes it yours, and the sweep will not overwrite it again."}
          </p>

          <div className="tri-sp-row">
            <StaffPicker
              label="Chief Endocrinologist who leads the workup"
              people={clinicians}
              value={sdId}
              open={openPicker === "sd"}
              onOpen={() => setOpenPicker("sd")}
              onClose={() => setOpenPicker(null)}
              onPick={setSdId}
            />
            <StaffPicker
              label="Consultant who sees them"
              people={consultants}
              value={doctorId}
              open={openPicker === "doctor"}
              onOpen={() => setOpenPicker("doctor")}
              onClose={() => setOpenPicker(null)}
              onPick={setDoctorId}
              disabled={consultLocked}
              chiefTag
            />
          </div>

          {rxMos.length > 0 && (
            <div className="tri-sp">
              <p className="tri-label">MO writing the prescription</p>
              <RxMoChips people={rxMos} value={rxMoId} onPick={setRxMoId} />
            </div>
          )}

          {consultLocked && (
            <p className="tri-dlg-note">
              {doctorLabel(card.assignment.doctorName) || "The consultant"} has started the consult,
              so the consultant can't be changed now.
            </p>
          )}
          {changingDoctor && (
            <p className="tri-dlg-note" role="status">
              {fee.isLoading
                ? "Checking the consultation fee…"
                : fee.isError
                  ? "The consultation fee could not be checked — the counter will settle any difference."
                  : fee.data && consultFeeText(fee.data, chosenName)}
            </p>
          )}
        </div>

        <div className="tri-dlg-acts">
          {card.categorySource === "coordinator" && (
            <button
              type="button"
              className="tri-btn"
              onClick={onReset}
              disabled={saving}
              title="Clear the override and let the engine decide again"
            >
              <Ico as={RotateCcw} size={13} /> Hand back to auto
            </button>
          )}
          <button type="button" className="tri-btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button
            type="button"
            className="tri-btn tri-btn--primary"
            disabled={!dirty || saving}
            onClick={() => onSave({ category, sdId, doctorId, rxMoId })}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
