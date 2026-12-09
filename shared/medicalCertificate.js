export const CERTIFICATE_TITLE = "Medical certificate";
export const CERTIFICATE_BODY_MAX = 4000;

export const certificateNumber = (id, year) => `MC-${year}-${String(id).padStart(6, "0")}`;

export const certificateDay = (iso) =>
  iso
    ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "UTC",
      })
    : "";
