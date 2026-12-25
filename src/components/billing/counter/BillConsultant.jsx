import { useEffect, useState } from "react";
import { doctorLabel, LAB_ONLY_LABEL } from "../../../../shared/labOnly.js";
import { useBillConsultants, useSetBillConsultant } from "../../../queries/hooks/useBilling";
import { useChangeToLabOnly } from "../../../queries/hooks/useGiniflowJourney";
import { toast } from "../../../stores/uiStore";
import { labOnlyNote } from "../../giniflow/LabOnlyDialog";
import { errorOf } from "../format";
import { CounterSelectField } from "./CounterSelect";

const hasConsultation = (bill) =>
  (bill.lines || []).some((line) => line.is_live && line.item_kind === "consultation");

function changeHint(bill, pickedId, options) {
  if (!pickedId) return null;
  if (options?.hospital_admin && pickedId === options.hospital_admin.id) {
    return hasConsultation(bill)
      ? "The consultation fee will be removed — this becomes a tests-only bill."
      : `This becomes a tests-only bill under ${LAB_ONLY_LABEL}.`;
  }
  return hasConsultation(bill)
    ? "The consultation fee will change to this doctor's."
    : "This doctor's consultation fee will be added to the bill.";
}

export default function BillConsultant({ bill, onBill }) {
  const draft = bill.status === "draft";
  const {
    data: options,
    isLoading,
    isError,
    isFetching,
    refetch,
  } = useBillConsultants(bill.id, { enabled: draft });
  const setConsultant = useSetBillConsultant();
  const current = bill.consultant?.id ? String(bill.consultant.id) : "";
  const [picked, setPicked] = useState(null);
  const [error, setError] = useState(null);
  const [moveVisit, setMoveVisit] = useState(true);
  const changeToLabOnly = useChangeToLabOnly();
  const saving = setConsultant.isPending || changeToLabOnly.isPending;

  useEffect(() => {
    setPicked(null);
    setError(null);
    setMoveVisit(true);
  }, [bill.id, current]);

  if (!draft) {
    return bill.consultant ? (
      <div className="bc-head__row">
        <span className="bc-field__lbl">Consultant</span>
        <span>{doctorLabel(bill.consultant.name)}</span>
      </div>
    ) : null;
  }

  const listed = [
    ...(options?.today || []),
    ...(options?.others || []),
    ...(options?.hospital_admin ? [options.hospital_admin] : []),
  ];
  const value = picked ?? current;
  const inGroup = (group) => (doctor) => ({ value: doctor.id, label: doctor.name, group });
  const consultantOptions = [
    ...(current && !listed.some((d) => String(d.id) === current)
      ? [{ value: current, label: doctorLabel(bill.consultant.name) }]
      : []),
    ...(options?.today || []).map(inGroup("Booked today")),
    ...(options?.others || []).map(inGroup("Other consultants")),
    ...(options?.hospital_admin
      ? [{ value: options.hospital_admin.id, label: `${LAB_ONLY_LABEL} (tests only)` }]
      : []),
  ];
  const hint = changeHint(bill, picked ? Number(picked) : null, options);
  const offersLabOnly =
    options?.can_become_lab_only &&
    options.hospital_admin &&
    value === String(options.hospital_admin.id);

  const save = async (e) => {
    e.preventDefault();
    const alsoVisit = offersLabOnly && moveVisit;
    if (!picked && !alsoVisit) return;
    setError(null);
    try {
      if (alsoVisit) {
        const changed = await changeToLabOnly.mutateAsync(bill.visit_id);
        toast(labOnlyNote("The visit", changed), "success", 6000);
      }
      const changed = await setConsultant.mutateAsync({
        billId: bill.id,
        visitId: bill.visit_id,
        consultantId: Number(value),
      });
      onBill(changed);
      if (changed.visit_moved_to_chief)
        toast(
          `The visit moved to ${changed.consultant?.name || "this doctor"} — Chief Endocrinologist journey`,
          "success",
          6000,
        );
      setPicked(null);
    } catch (err) {
      setError(errorOf(err, "The consultant could not be changed"));
    }
  };

  return (
    <form className="bc-head__row" onSubmit={save}>
      <CounterSelectField
        label="Consultant"
        placeholder="Choose a consultant"
        value={value}
        options={consultantOptions}
        disabled={isLoading || saving}
        onChange={(next) => setPicked(next === current ? null : next)}
      />
      <button
        type="submit"
        className="st-btn st-btn-grn"
        disabled={saving || !(picked || (offersLabOnly && moveVisit))}
      >
        {saving ? "Changing…" : picked || !offersLabOnly ? "Change consultant" : "Change visit"}
      </button>
      {offersLabOnly && (
        <label className="bc-check">
          <input
            type="checkbox"
            checked={moveVisit}
            disabled={saving}
            onChange={(e) => setMoveVisit(e.target.checked)}
          />
          Also change today&apos;s visit to lab only — removes the doctor stops
        </label>
      )}
      {hint && <span className="bc-head__hint">{hint}</span>}
      {isError && !options && (
        <span className="bc-err" role="alert">
          The consultant list could not be loaded.{" "}
          <button
            type="button"
            className="st-btn st-btn-g"
            disabled={isFetching}
            onClick={() => refetch()}
          >
            {isFetching ? "Loading…" : "Try again"}
          </button>
        </span>
      )}
      {error && (
        <span className="bc-err" role="alert">
          {error}
        </span>
      )}
    </form>
  );
}
