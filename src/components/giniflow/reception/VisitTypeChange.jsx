import { useState } from "react";
import { useFlowVisitTypes } from "../../../queries/hooks/useFlow";
import { useChangeVisitType } from "../../../queries/hooks/useGiniflowJourney";
import { stepIsFinished } from "../../../../shared/journeyOrder.js";
import { requestErrorOf } from "../../billing/format";
import ConfirmModal from "../../ui/ConfirmModal";
import { VisitTypePicker, minutesOf } from "../JourneyBuilder";
import LabOnlyDialog from "../LabOnlyDialog";
import PaneSection from "./PaneSection";

export default function VisitTypeChange({ arrival, journey, onNote }) {
  const { data: visitTypes = [] } = useFlowVisitTypes();
  const change = useChangeVisitType();
  const [picked, setPicked] = useState(null);
  const [toLabOnly, setToLabOnly] = useState(false);
  const [error, setError] = useState("");
  const labOnly = !!arrival.samplesOnly;
  const types = visitTypes.filter((t) => !t.for_lab_only);
  const current = labOnly ? "Lab only" : types.find((t) => t.id === journey.visitTypeId)?.label;
  const finished = journey.steps.filter(stepIsFinished).length;

  const close = () => {
    setPicked(null);
    setError("");
  };
  const submit = async () => {
    setError("");
    try {
      await change.mutateAsync({ visitId: arrival.visitId, visitTypeId: picked.id });
      onNote(`${arrival.name}: visit type changed to ${picked.label}`);
      close();
    } catch (e) {
      setError(requestErrorOf(e, "The visit type could not be changed. Try again."));
    }
  };

  return (
    <PaneSection title="What is this visit?">
      <VisitTypePicker
        visitTypes={types}
        visitTypeId={journey.visitTypeId}
        onTypeChange={(id) => {
          if (labOnly || id !== journey.visitTypeId) setPicked(types.find((t) => t.id === id));
        }}
        labOnly={labOnly}
        labOnlyMinutes={minutesOf(journey.steps)}
        onLabOnly={arrival.canBecomeLabOnly ? () => setToLabOnly(true) : undefined}
      />
      <ConfirmModal
        open={!!picked}
        variant="brand"
        title={`Change this visit to ${picked?.label}?`}
        message={
          <>
            <p style={{ margin: "0 0 8px" }}>
              <strong>
                {[arrival.name, arrival.fileNo || "no file no", current && `now ${current}`]
                  .filter(Boolean)
                  .join(" · ")}
              </strong>
            </p>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>
                {finished > 0
                  ? `The ${finished} step${finished === 1 ? "" : "s"} already done or in progress stay. The steps of ${picked?.label} come after them.`
                  : `The steps are replaced with the steps of ${picked?.label}.`}
              </li>
              <li>Steps you added by hand and ordered tests stay.</li>
              <li>
                Billing uses the new type from now on. A consultation already on the bill stays.
                Check it on the Bill tab.
              </li>
            </ul>
          </>
        }
        confirmLabel={change.isPending ? "Changing…" : "Change visit type"}
        busy={change.isPending}
        error={error || null}
        onConfirm={submit}
        onCancel={() => {
          if (!change.isPending) close();
        }}
      />
      {toLabOnly && (
        <LabOnlyDialog arrival={arrival} onClose={() => setToLabOnly(false)} onNote={onNote} />
      )}
    </PaneSection>
  );
}
