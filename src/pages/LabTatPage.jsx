import LabReportsPage from "./LabReportsPage";
import { LAB_TAT_REPORT } from "../../shared/labTat.js";

export default function LabTatPage() {
  return <LabReportsPage only={LAB_TAT_REPORT} title="Lab TAT" />;
}
