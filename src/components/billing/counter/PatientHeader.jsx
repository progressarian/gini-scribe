import { useEffect, useMemo, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import api from "../../../services/api";
import {
  useDeposit,
  usePatientSchemeList,
  useSetBillCategory,
  usePatientMemberships,
} from "../../../queries/hooks/useBilling";
import { cardBalanceText } from "./MembershipBox";
import { errorOf, fromPaise } from "../format";
import LoadingCard from "./LoadingCard";
import BillConsultant from "./BillConsultant";
import { CounterSelectField } from "./CounterSelect";
import Ico from "../../giniflow/Ico";
import useEditFinalBill from "./useEditFinalBill";
import { CGHS } from "../../../../shared/cghsSubCategory.js";

export const readFile = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(String(e.target.result).split(",")[1]);
    reader.onerror = () => reject(new Error("Could not read that file"));
    reader.readAsDataURL(file);
  });

const labelOf = (entry) => entry.category.display_label || entry.category.label;

const SEX_WORD = { M: "Male", F: "Female" };

export const initialsOf = (name) =>
  (name || "?")
    .replace(/^(mrs?|ms|dr|smt|shri)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join("");

export function BillOpening({ patient, onClose }) {
  const sex = (patient?.sex || "")[0] || "";
  return (
    <>
      <section className="bc-card bc-head" aria-label="Patient">
        <div className="bc-head__top">
          <span className="bc-avatar bc-avatar--lg" aria-hidden="true">
            {initialsOf(patient?.name)}
          </span>
          <div className="bc-head__who">
            <h2 className="bc-head__name">{patient?.name || "Opening the bill…"}</h2>
            {patient && (
              <div className="bc-head__meta">
                {patient.fileNo || "—"}
                {" • "}
                {patient.age ?? "—"}
                {sex}
                {SEX_WORD[sex] ? ` • ${SEX_WORD[sex]}` : ""}
              </div>
            )}
          </div>
          {patient?.statusLabel && <span className="bc-head__state">{patient.statusLabel}</span>}
          <button
            type="button"
            className="st-btn st-btn-g bc-head__close"
            aria-label={`Close ${patient?.name || "this patient"}`}
            onClick={onClose}
          >
            ✕ Close
          </button>
        </div>
      </section>
      <div className="bc-bill">
        <div className="bc-bill__work">
          <LoadingCard title="Bill Items" text="Opening the bill…" lines={4} />
          <LoadingCard title="Add items" text="Ready once the bill is open" lines={1} />
          <LoadingCard
            title="Lab report, HealthRay bill and reception payments"
            text="Checking what was ordered, billed and paid today…"
          />
          <LoadingCard title="Scanned billing reports" text="Loading scanned reports…" lines={1} />
        </div>
        <div className="bc-bill__summary">
          <LoadingCard title="Bill Summary" text="Working out the totals…" lines={3} />
          <LoadingCard title="Discounts" text="Checking discounts…" lines={1} />
          <LoadingCard title="Bill actions" text="Available once the bill is open" lines={1} />
        </div>
      </div>
    </>
  );
}

export default function PatientHeader({
  patient,
  bill,
  needsCategory,
  suggestions,
  onBill,
  onClose,
  form,
  onDeposit,
}) {
  const { data: schemes } = usePatientSchemeList();
  const { data: deposit } = useDeposit(bill.patient_id);
  const { data: memberCards = [] } = usePatientMemberships(
    bill.patient_id,
    `${bill.id}:${bill.status}`,
  );
  const setCategory = useSetBillCategory();
  const current = bill.category || "";
  const chosen = form.value.chosen ?? current;
  const [cardNo, setCardNo] = useState("");
  const [referralNo, setReferralNo] = useState("");
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);
  const [choices, setChoices] = useState([]);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef(null);
  const categoryRef = useRef(null);
  const [focusCategory, setFocusCategory] = useState(false);
  const editFinal = useEditFinalBill({ bill, onBill });

  useEffect(() => {
    setChoices([]);
  }, [bill.id, bill.category]);

  useEffect(() => {
    setSaved(null);
  }, [bill.id]);

  useEffect(() => {
    if (!focusCategory || !bill.editable) return;
    categoryRef.current?.querySelector("button, input, select")?.focus();
    setFocusCategory(false);
  }, [focusCategory, bill.editable]);

  useEffect(() => {
    setCardNo("");
    setReferralNo("");
  }, [form.clears]);

  const list = useMemo(() => schemes || [], [schemes]);
  const categoryOptions = useMemo(
    () => [
      { value: "", label: "General (no category)" },
      ...list
        .filter((s) => !s.parent_code)
        .flatMap((top) => {
          const subs = list.filter((s) => s.parent_code === top.code);
          return subs.length
            ? subs.map((sub) => ({ value: sub.code, label: sub.label, group: top.label }))
            : [{ value: top.code, label: top.label }];
        }),
    ],
    [list],
  );
  const scheme = list.find((s) => s.code === bill.category) || null;
  const parent = scheme ? list.find((s) => s.code === scheme.parent_code) : null;
  const needs = (flag) => Boolean(scheme?.[flag] || parent?.[flag]);
  const needsCard = needs("requires_ref");
  const needsReferral = needs("requires_referral") || bill.category === CGHS.paid;
  const needsDoc = needs("requires_referral_doc");

  const labelFor = (code) => {
    const found = list.find((s) => s.code === code);
    const top = found ? list.find((s) => s.code === found.parent_code) : null;
    return found ? (top ? `${top.label} › ${found.label}` : found.label) : code;
  };

  const save = async (body) => {
    setError(null);
    setSaved(null);
    setChoices([]);
    try {
      const next = await setCategory.mutateAsync({
        billId: bill.id,
        visitId: bill.visit_id,
        ...body,
      });
      onBill(next);
      if (next.profile_saved) {
        setSaved(
          body.category
            ? `Saved to the patient's profile — future bills start as ${labelFor(body.category)}.`
            : "Removed from the patient's profile — future bills start as General.",
        );
      }
      if (body.category !== undefined) {
        form.set("chosen", (was) => (was === body.category ? null : was));
      }
      return true;
    } catch (e) {
      setError(errorOf(e, "That could not be saved"));
      if (e?.response?.data?.needs_sub_category) setChoices(e.response.data.suggestions || []);
      return false;
    }
  };

  const upload = async (file) => {
    setError(null);
    setUploading(true);
    try {
      const base64 = await readFile(file);
      const { data: doc } = await api.post(`/api/patients/${bill.patient_id}/documents`, {
        doc_type: "referral",
        title: `Referral — ${file.name}`,
        file_name: file.name,
        source: "billing_counter",
      });
      await api.post(`/api/documents/${doc.id}/upload-file`, {
        base64,
        mediaType: file.type || "application/pdf",
        fileName: file.name,
      });
      await save({ referral_doc_id: doc.id });
    } catch (e) {
      setError(errorOf(e, "That scan could not be saved"));
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const isDraft = bill.status === "draft";
  const editing = Boolean(bill.editing);

  const changeCategory = async () => {
    if (!bill.editable) {
      form.set("chosen", null);
      if (!(await editFinal.start())) return;
    }
    setFocusCategory(true);
  };
  const offered = choices.length ? choices : needsCategory ? suggestions || [] : [];

  return (
    <section className="bc-card bc-head" aria-label="Patient">
      <div className="bc-head__top">
        <span className="bc-avatar bc-avatar--lg" aria-hidden="true">
          {initialsOf(patient?.name)}
        </span>
        <div className="bc-head__who">
          <h2 className="bc-head__name">{patient?.name || "—"}</h2>
          <div className="bc-head__meta">
            {patient?.fileNo || "—"}
            {" • "}
            {bill.patient_age ?? patient?.age ?? "—"}
            {(patient?.sex || "")[0] || ""}
            {SEX_WORD[(patient?.sex || "")[0]] ? ` • ${SEX_WORD[(patient?.sex || "")[0]]}` : ""}
          </div>
        </div>
        <span className="badge b-ink bc-head__cat">
          {bill.category_label || (needsCategory ? "Category not confirmed" : "General")}
        </span>
        {(bill.editable || editFinal.allowed) && (
          <button
            type="button"
            className="bc-head__change"
            disabled={editFinal.starting}
            onClick={changeCategory}
          >
            <Ico as={Pencil} size={12} />
            {editFinal.starting ? "Opening…" : "Change category"}
          </button>
        )}
        {patient?.statusLabel && <span className="bc-head__state">{patient.statusLabel}</span>}
        {bill.payer_name && <span className="bc-head__payer">Payer: {bill.payer_name}</span>}
        {memberCards
          .filter((card) => card.status === "active")
          .slice(0, 2)
          .map((card) => (
            <span
              key={card.id}
              className="bc-head__member"
              title={`${card.plan.name} — ${cardBalanceText(card)}`}
            >
              Member {card.card_no} · {card.consult_left} consultation
              {card.consult_left === 1 ? "" : "s"} left
            </span>
          ))}
        {deposit && (
          <button
            type="button"
            className="bc-head__deposit"
            onClick={onDeposit}
            aria-label={
              deposit.balance > 0
                ? `Deposit ${fromPaise(deposit.balance)} — show the deposit`
                : "Add deposit"
            }
          >
            {deposit.balance > 0 ? `Deposit ${fromPaise(deposit.balance)}` : "Add deposit"}
          </button>
        )}
        <button
          type="button"
          className="st-btn st-btn-g bc-head__close"
          aria-label={`Close ${patient?.name || "this patient"}`}
          onClick={onClose}
        >
          ✕ Close
        </button>
      </div>

      {isDraft && offered.length > 0 && (
        <div className="bc-head__suggest">
          <span className="bc-head__hint">
            {choices.length
              ? "That category has sub-categories — choose one:"
              : "Suggested from this patient's booking:"}
          </span>
          {offered.map((entry) => (
            <button
              key={entry.category.code}
              type="button"
              className="st-btn st-btn-blu"
              disabled={setCategory.isPending}
              onClick={() => save({ category: entry.category.code })}
            >
              {labelOf(entry)}
            </button>
          ))}
        </div>
      )}

      {bill.editable && (
        <form
          ref={categoryRef}
          className="bc-head__row"
          onSubmit={(e) => {
            e.preventDefault();
            save({ category: chosen });
          }}
        >
          <CounterSelectField
            label="Category"
            value={chosen}
            options={categoryOptions}
            onChange={(next) => form.set("chosen", next === current ? null : next)}
          />
          <button type="submit" className="st-btn st-btn-grn" disabled={setCategory.isPending}>
            {setCategory.isPending ? "Updating the bill…" : "Confirm category"}
          </button>
          {editing && (
            <span className="bc-head__hint">
              Confirming updates every price on bill {bill.bill_no}. Then choose Save changes and
              give a reason.
            </span>
          )}
        </form>
      )}
      {saved && (
        <div className="bc-note" role="status">
          {saved}
        </div>
      )}

      <BillConsultant key={bill.id} bill={bill} onBill={onBill} form={form} editFinal={editFinal} />

      {(needsCard || needsReferral || needsDoc) && (
        <form
          className="bc-head__row"
          onSubmit={(e) => {
            e.preventDefault();
            save({
              ...(needsCard && cardNo.trim() ? { scheme_ref: cardNo.trim() } : {}),
              ...(needsReferral && referralNo.trim() ? { referral_no: referralNo.trim() } : {}),
            }).then((ok) => {
              if (!ok) return;
              setCardNo("");
              setReferralNo("");
            });
          }}
        >
          {needsCard && (
            <label className="bc-field">
              <span className="bc-field__lbl">Card number</span>
              <input
                className="bc-field__in"
                value={cardNo}
                placeholder={bill.scheme_ref || "Not on file"}
                onChange={(e) => setCardNo(e.target.value)}
              />
            </label>
          )}
          {needsReferral && (
            <label className="bc-field">
              <span className="bc-field__lbl">Referral number</span>
              <input
                className="bc-field__in"
                value={referralNo}
                placeholder={bill.referral_no || "Not on file"}
                onChange={(e) => setReferralNo(e.target.value)}
              />
            </label>
          )}
          {needsDoc && (
            <label className="bc-field">
              <span className="bc-field__lbl">
                Referral scan {bill.referral_doc_id ? "(on file)" : ""}
              </span>
              <input
                ref={fileRef}
                className="bc-field__in"
                type="file"
                accept="image/*,application/pdf"
                disabled={uploading}
                onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])}
              />
            </label>
          )}
          {(needsCard || needsReferral) && (
            <button type="submit" className="st-btn" disabled={setCategory.isPending}>
              Save numbers
            </button>
          )}
        </form>
      )}

      {(error || editFinal.error) && (
        <div className="bc-err" role="alert">
          {error || editFinal.error}
        </div>
      )}
    </section>
  );
}
