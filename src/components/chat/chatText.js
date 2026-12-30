import { formatDate } from "../../../shared/dateFormat.js";

export const initialOf = (name) => (name || "P").trim().charAt(0).toUpperCase() || "P";

export const timeOf = (iso) =>
  iso ? new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "";

export const dayOf = (iso) => formatDate(iso);

export const dayLabelOf = (iso) => {
  if (!iso) return "";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = dayOf(iso);
  if (day === dayOf(new Date())) return "Today";
  return day === dayOf(yesterday) ? "Yesterday" : day;
};

export const recentOf = (iso) => {
  if (!iso) return "";
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString() ? timeOf(iso) : formatDate(date);
};

export const groupByDay = (messages) => {
  const groups = [];
  for (const message of messages) {
    const day = dayOf(message.created_at);
    const last = groups[groups.length - 1];
    if (last?.day === day) last.messages.push(message);
    else groups.push({ day, messages: [message] });
  }
  return groups;
};
