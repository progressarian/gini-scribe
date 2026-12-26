export function toISTDate(dateStr) {
  if (!dateStr) return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().split("T")[0];
  const d = new Date(dateStr);
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().split("T")[0];
}

// ── Map HealthRay record type → our frontend doc_type ───────────────────────
export function mapRecordType(recordType, fileName) {
  const rt = (recordType || "").toLowerCase();
  const fn = (fileName || "").toLowerCase();

  if (rt.includes("prescription") || rt.includes("rx")) return "prescription";
  if (rt.includes("lab report")) return "blood";
  if (fn.includes("echo")) return "echo";
  if (fn.includes("tmt") || fn.includes("treadmill") || fn.includes("stress test")) return "tmt";
  if (fn.includes("ecg") || fn.includes("ekg")) return "ecg";
  if (fn.includes("mri") || fn.includes("ct scan")) return "mri";
  if (fn.includes("ultrasound") || fn.includes("usg") || fn.includes("sonography"))
    return "ultrasound";
  if (fn.includes("abi")) return "abi";
  if (fn.includes("vpt")) return "vpt";

  // Generic imaging bucket — only after the specific modality checks above.
  if (rt.includes("x-ray") || rt.includes("xray")) return "xray";

  if (fn.includes("blood") || fn.includes("lab") || fn.includes("report")) return "blood";

  return "other";
}
