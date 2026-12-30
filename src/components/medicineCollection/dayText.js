import { formatDate } from "../../../shared/dateFormat.js";

export const dayText = (day) => (day ? formatDate(String(day).slice(0, 10)) : "—");
