import { useState } from "react";
import { fmtDate } from "../../utils/helpers";
import {
  useDoctorChoices,
  usePastedVisitContext,
  useSavePastedVisit,
} from "../../queries/hooks/usePastedVisit";
import { requestErrorOf } from "../billing/format";
import ConfirmModal from "../ui/ConfirmModal";
import EditableRows from "./EditableRows";
import PlanCard from "./PlanCard";
import VisitHeader from "./VisitHeader";
import VitalsCard from "./VitalsCard";
import {
  DIAGNOSIS_COLUMNS,
  LAB_COLUMNS,
  MEDICINE_COLUMNS,
  PREVIOUS_COLUMNS,
  formOf,
  isOtherPerson,
  payloadOf,
  problemsOf,
} from "./visitForm";
import { doctorLabel } from "../../../shared/labOnly.js";

export default function ReviewForm({ result, onSaved, onBack }) {
  const [form, setForm] = useState(() => formOf(result));
  const [checked, setChecked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const save = useSavePastedVisit();
  const { data: doctors = [] } = useDoctorChoices();
  const { data: context } = usePastedVisitContext(
    form.patient?.id,
    form.visit_date,
    form.doctor_id,
  );

  const existing = context?.existing;
  const saveLabel = existing ? "Update visit" : "Create appointment";

  const set = (changes) => setForm((prev) => ({ ...prev, ...changes }));
  const found = problemsOf(form);
  const problems = checked ? found : {};
  const blocked = Object.keys(found).length > 0 || Boolean(existing?.written_in_scribe);
  const doctorName = doctors.find((d) => d.id === form.doctor_id)?.name;
  const visitDoctor = existing?.doctor_name || doctorName;

  const review = (e) => {
    e.preventDefault();
    setChecked(true);
    save.reset();
    if (!blocked) setConfirming(true);
  };

  const confirm = async () => {
    try {
      const saved = await save.mutateAsync(payloadOf(form, result, existing));
      onSaved({
        ...saved,
        patient: form.patient,
        doctorName: visitDoctor,
        visit_date: form.visit_date,
      });
    } catch {
      setConfirming(true);
    }
  };

  const rows = (key, title, noun, columns, hint) => (
    <EditableRows
      title={title}
      noun={noun}
      hint={hint}
      columns={columns}
      rows={form[key]}
      onChange={(next) => set({ [key]: next })}
      problem={problems[key]}
      showGaps={checked}
    />
  );

  return (
    <form className="pv-form" onSubmit={review} noValidate aria-label="Review prescription">
      <VisitHeader
        form={form}
        set={set}
        result={result}
        context={form.patient && context}
        problems={problems}
        onClose={onBack}
      />
      <div className="bc-bill">
        <div className="bc-bill__work">
          <section className="pv-check" role="status">
            <strong>Check every value against the prescription before saving.</strong>
            {result.unclear.length ? (
              <ul>
                {result.unclear.map((text) => (
                  <li key={text}>{text}</li>
                ))}
              </ul>
            ) : null}
          </section>
          {rows("diagnoses", "Diagnoses", "diagnosis", DIAGNOSIS_COLUMNS)}
          {rows("medications", "Medicines", "medicine", MEDICINE_COLUMNS)}
          {rows(
            "labs",
            "Test results",
            "result",
            LAB_COLUMNS,
            existing
              ? "Results that came from a prescription are corrected. Lab reports already on file are kept as they are."
              : "Results already on file for the same test and date are kept as they are.",
          )}
          {rows(
            "previous_medications",
            "Previous medicines",
            "previous medicine",
            PREVIOUS_COLUMNS,
          )}
          <details className="bc-card pv-source">
            <summary>Pasted prescription text</summary>
            <pre>{result.note}</pre>
          </details>
        </div>
        <div className="bc-bill__summary">
          <VitalsCard
            vitals={form.vitals}
            onChange={(vitals) => set({ vitals })}
            problems={problems}
          />
          <PlanCard form={form} set={set} />
          <div className="bc-card pv-save">
            {checked && blocked ? (
              <p className="bc-err" role="alert">
                {existing?.written_in_scribe
                  ? "This visit's prescription was written in Scribe and can't be updated here."
                  : "Fix the highlighted fields first."}
              </p>
            ) : null}
            <button type="submit" className="st-btn pv-primary">
              {saveLabel}
            </button>
          </div>
        </div>
      </div>
      <ConfirmModal
        open={confirming}
        title={existing ? "Update this visit?" : "Create this appointment?"}
        variant="brand"
        confirmLabel={save.isPending ? "Saving…" : saveLabel}
        busy={save.isPending}
        error={save.isError ? requestErrorOf(save.error, "The visit could not be saved") : null}
        onCancel={() => setConfirming(false)}
        onConfirm={confirm}
        message={
          <dl className="pv-review">
            <dt>Patient</dt>
            <dd>
              {form.patient?.name} ({form.patient?.file_no || "no patient ID"})
            </dd>
            {isOtherPerson(form.patient, result.header) ? (
              <>
                <dt>On prescription</dt>
                <dd className="pv-differs">{result.header.name} (different name)</dd>
              </>
            ) : null}
            <dt>Doctor</dt>
            <dd>
              {doctorLabel(visitDoctor)}
              {doctorLabel(visitDoctor) !== doctorLabel(doctorName) ? (
                <span className="pv-differs">
                  {" "}
                  (you chose {doctorLabel(doctorName)}; the visit's doctor won't change)
                </span>
              ) : null}
            </dd>
            <dt>Visit date</dt>
            <dd>{form.visit_date ? fmtDate(form.visit_date) : ""}</dd>
            <dt>{existing ? "Prescription" : "Adds"}</dt>
            <dd>
              {form.diagnoses.length} diagnoses, {form.labs.length} test results,{" "}
              {form.medications.length} medicines, {form.tests.length} tests to order
            </dd>
            {existing ? (
              <>
                <dt>Already in the visit</dt>
                <dd>
                  Replaced by what you filled in. Sections you left empty, the visit time and the
                  visit type stay as they are.
                </dd>
              </>
            ) : null}
            <dt>Current medicines</dt>
            <dd>
              {context?.newer_date
                ? "Not changed. The patient has newer records."
                : existing
                  ? "These medicines are added or updated. Any added by an earlier paste of this visit and no longer listed are stopped."
                  : "These medicines are added or updated. Others on the list stay as they are."}
            </dd>
          </dl>
        }
      />
    </form>
  );
}
