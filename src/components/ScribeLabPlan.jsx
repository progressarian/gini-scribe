import usePlanStore, { resolveLabPlan } from "../stores/planStore";
import useClinicalStore from "../stores/clinicalStore";
import LabPlanField from "./giniflow/LabPlanField.jsx";

const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

export default function ScribeLabPlan({ nextVisitDate }) {
  const conData = useClinicalStore((s) => s.conData);
  const labAtGini = usePlanStore((s) => s.labAtGini);
  const labTestDate = usePlanStore((s) => s.labTestDate);
  const setLabPlan = usePlanStore((s) => s.setLabPlan);

  return (
    <LabPlanField
      value={resolveLabPlan({ labAtGini, labTestDate }, conData)}
      onChange={setLabPlan}
      fromDate={todayIst()}
      nextVisitDate={nextVisitDate || conData?.follow_up?.date || ""}
    />
  );
}
