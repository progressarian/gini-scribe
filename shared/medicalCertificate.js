import { formatDate } from "./dateFormat.js";

export const CERTIFICATE_TITLE = "Medical certificate";
export const CERTIFICATE_BODY_MAX = 4000;

export const certificateNumber = (id, year) => `MC-${year}-${String(id).padStart(6, "0")}`;

export const certificateDay = (iso) => formatDate(iso);
