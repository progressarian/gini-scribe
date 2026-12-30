import { formatDateTime } from "../../../shared/dateFormat.js";

export const patientCount = (n) =>
  `${n.toLocaleString("en-IN")} ${n === 1 ? "patient" : "patients"}`;

export const whenText = (value) => formatDateTime(value);
