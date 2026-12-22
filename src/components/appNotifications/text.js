export const patientCount = (n) =>
  `${n.toLocaleString("en-IN")} ${n === 1 ? "patient" : "patients"}`;

export const whenText = (value) =>
  value
    ? new Date(value).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    : "";
