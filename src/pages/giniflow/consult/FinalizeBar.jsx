import {
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Hourglass,
  Microscope,
  Pill,
  Smartphone,
  TriangleAlert,
  X,
} from "lucide-react";
import Ico from "../../../components/giniflow/Ico";
import { useState } from "react";
import { useFinalize, useFinalizePreview } from "../../../queries/hooks/useGiniflowPrescription";
import { INTENDED_BY_PRESCRIBER } from "../../../../shared/giniflowInteractions.js";
import { LAB_PLAN_MESSAGES } from "../../../../shared/followUp.js";

// Finalize — the fan-out, brief §2.3 trigger 4.
//
// Irreversible: the log only moves forward, so there is no undo and a mis-tap
// cannot be corrected by a further event. It therefore states what it is about
// to do, in the prototype's own words, before it will do it.

export default function FinalizeBar({
  visitId,
  onDone,
  onToast,
  requestRef,
  nextVisitDate,
  vitalsNote = null,
  onOpen,
  onBeforeFinalize,
}) {
  const [printAfter, setPrintAfter] = useState(false);
  const [open, setOpenState] = useState(false);
  const setOpen = (value) => {
    if (value) onOpen?.();
    setOpenState(value);
  };
  const { data: preview, isLoading } = useFinalizePreview(visitId, open);
  const finalize = useFinalize(visitId);
  if (requestRef) requestRef.current = () => setOpen(true);
  const noNextVisit = !nextVisitDate;

  const unexplained = preview?.interactions?.blocking?.length ?? 0;
  const undecided = preview?.undecidedProposals ?? 0;
  const labProblem = preview?.labPlanProblem ?? null;
  const needsDecision = unexplained > 0 || undecided > 0 || noNextVisit || !!labProblem;

  const run = async (print = false, interactionReason = null) => {
    setPrintAfter(print);
    try {
      await onBeforeFinalize?.();
    } catch (e) {
      onToast(e.message);
      return;
    }
    finalize.mutate(interactionReason ? { interactionReason } : undefined, {
      onSuccess: (r) => {
        setOpen(false);
        onDone(r, { print });
      },
      onError: (e) => onToast(e?.response?.data?.error || "Finalize failed — nothing was written"),
    });
  };

  return (
    <>
      <div className="fin-bar fin-bottom">
        <div>
          <strong>Finish this consultation</strong>
          <span>
            Sends the prescription to the pharmacy and the medicine card to the patient&apos;s app.
          </span>
          {noNextVisit && (
            <span className="fin-edit-need">
              <Ico as={CalendarDays} size={13} /> No next visit set yet.
            </span>
          )}
        </div>
        <button type="button" className="btn-fin" onClick={() => setOpen(true)}>
          Finalize <Ico as={ArrowRight} />
        </button>
      </div>

      {open && (
        <div
          className="tmodal open"
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="tbox confirm" role="alertdialog" aria-label="Confirm finalize">
            <div className="tb-hd">
              <div>
                <div className="tb-name">Finalize and send?</div>
                <div className="tb-meta">You can still edit the medicines after finalizing</div>
              </div>
              <button className="tb-cls" onClick={() => setOpen(false)} aria-label="Close">
                <Ico as={X} size={14} />
              </button>
            </div>
            <div className="tb-body">
              {noNextVisit && (
                <div className="fin-warn fin-need-next" role="status">
                  <Ico as={CalendarDays} size={13} /> No next visit set — the prescription will go
                  out without a follow-up date.
                </div>
              )}
              {vitalsNote && (
                <div className="fin-warn fin-need-next" role="status">
                  <Ico as={TriangleAlert} size={13} /> {vitalsNote}
                </div>
              )}
              {labProblem && (
                <div className="fin-warn fin-need-next" role="alert">
                  <Ico as={Microscope} /> {LAB_PLAN_MESSAGES[labProblem]} — fix it in the Care plan
                  before finalizing.
                </div>
              )}
              {isLoading && <div className="cn-empty">Checking what will be sent…</div>}
              {preview && (
                <ul className="fin-list">
                  <li>
                    <Ico as={Pill} /> <strong>{preview.medicines}</strong> medicine
                    {preview.medicines === 1 ? "" : "s"} to the pharmacy
                    {preview.stopped ? ` · ${preview.stopped} stopped` : ""}
                  </li>
                  <li>
                    <Ico as={Smartphone} /> Medicine card to the patient&apos;s app
                  </li>
                  {preview.tests > 0 && (
                    <li>
                      <Ico as={Microscope} /> <strong>{preview.tests}</strong> test
                      {preview.tests === 1 ? "" : "s"} to lab and reception
                    </li>
                  )}
                  {/* Named, not counted — "Ophthalmology referral" is
                      actionable, "1 referral" is not (19 §6). The letters are
                      written after the commit, so a slow render can never
                      strand the patient before pharmacy. */}
                  {preview.referrals?.map((r) => (
                    <li key={r.id}>
                      <Ico as={ArrowUpRight} /> {r.label} — letter{" "}
                      {r.hasLetter ? "already generated" : "generated now"}
                    </li>
                  ))}
                  {preview.pendingTests > 0 && (
                    <li className="fin-warn">
                      <Ico as={Hourglass} /> {preview.pendingTests} test
                      {preview.pendingTests === 1 ? "" : "s"} still pending — you can finalize now
                      and update the prescription later
                    </li>
                  )}
                  {preview.outOfStock.length > 0 && (
                    <li className="fin-warn">
                      <Ico as={TriangleAlert} /> Out of stock: {preview.outOfStock.join(", ")} — the
                      pharmacy will be warned
                    </li>
                  )}
                  {undecided > 0 && (
                    <li className="fin-warn">
                      <Ico as={TriangleAlert} /> {undecided} proposal{undecided === 1 ? "" : "s"}{" "}
                      not reviewed — medicines on the list go to the pharmacy as shown
                    </li>
                  )}
                  {unexplained > 0 && (
                    <li className="fin-warn">
                      <Ico as={TriangleAlert} /> Severe interaction:{" "}
                      {preview.interactions.blocking.map((f) => f.medicines.join(" + ")).join("; ")}{" "}
                      — close and resolve it in the interaction check, or finalize if it is intended
                    </li>
                  )}
                  {preview.interactions?.unchecked?.length > 0 && (
                    <li className="fin-warn">
                      <Ico as={TriangleAlert} /> {preview.interactions.unchecked.length} medicine
                      {preview.interactions.unchecked.length === 1 ? "" : "s"} could not be
                      interaction-checked: {preview.interactions.unchecked.join(", ")}
                    </li>
                  )}
                  {preview.medicines === 0 && (
                    <li className="fin-warn">
                      <Ico as={TriangleAlert} /> No medicines in the prescription. The patient will
                      reach the pharmacy with nothing to collect.
                    </li>
                  )}
                </ul>
              )}
              {needsDecision ? (
                <div className="cf-actions">
                  <button type="button" className="btn btn-g" onClick={() => setOpen(false)}>
                    Close & resolve
                  </button>
                  <button
                    type="button"
                    className="btn btn-tl"
                    disabled={finalize.isPending || !!labProblem}
                    onClick={() => run(false, unexplained > 0 ? INTENDED_BY_PRESCRIBER : null)}
                  >
                    {finalize.isPending ? "Finalizing…" : "Finalize prescription"}
                  </button>
                </div>
              ) : (
                <div className="cf-actions">
                  <button type="button" className="btn btn-g" onClick={() => setOpen(false)}>
                    Not yet
                  </button>
                  <button
                    type="button"
                    className="btn btn-g"
                    disabled={finalize.isPending}
                    onClick={() => run(true)}
                  >
                    {finalize.isPending && printAfter ? "Finalizing…" : "Finalize & print"}
                  </button>
                  <button
                    type="button"
                    className="btn btn-tl"
                    disabled={finalize.isPending}
                    onClick={() => run(false)}
                  >
                    {finalize.isPending && !printAfter ? "Finalizing…" : "Yes — finalize"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
