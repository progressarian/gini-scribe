import { CHIEF_WORK_STATUSES, STATUS_LABEL } from "../../shared/giniflowStatus.js";

const BEFORE_VITALS = CHIEF_WORK_STATUSES.slice(0, CHIEF_WORK_STATUSES.indexOf("vitals_done"));
const TEST_DONE = ["uploaded", "reported", "sent_outside", "cancelled"];

export const isBeforeConsult = (status) =>
  CHIEF_WORK_STATUSES.includes(status) && status !== "with_sd";

const openOrders = (orders) =>
  (orders || []).filter((o) => o.urgency === "today" && !TEST_DONE.includes(o.sample_status));

export const whereIsPatient = ({ status, orders }) =>
  [STATUS_LABEL[status] || status, openOrders(orders).length > 0 && "tests still in progress"]
    .filter(Boolean)
    .join(" · ");

export const vitalsOpenNote = ({ status }) =>
  BEFORE_VITALS.includes(status)
    ? "Vitals are not done yet, and the vitals desk will no longer see this patient."
    : null;

export const testsOpenNote = ({ orders }) => {
  const names = openOrders(orders).flatMap((o) => o.tests || []);
  return names.length ? `Tests still open: ${names.join(", ")}.` : null;
};
