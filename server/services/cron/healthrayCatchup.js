import pool from "../../config/db.js";
import { createLogger } from "../logger.js";
import { getLoginCooldownMs } from "../healthray/client.js";
import { msUntilSyncHours } from "../healthray/syncHours.js";
import {
  failMissedDay,
  finishMissedDay,
  markAppointmentsCaughtUp,
  postponeMissedDay,
  readMissedDays,
} from "../healthray/missedDays.js";
import { labCaseListOnly, manualFloor } from "../../../shared/manualFloor.js";
import { runSync } from "./healthraySync.js";
import { runLabSync } from "./labSync.js";

const { log, error } = createLogger("HealthRay Catch-up");

const labSyncEnabled = () => labCaseListOnly() || !manualFloor();
const syncLabDay = (date) => runLabSync(date, { listOnly: labCaseListOnly(), pastDay: true });
const isPaused = () => getLoginCooldownMs() > 0 || msUntilSyncHours() > 0;

let inFlight = false;

async function catchUpDay(entry, { syncAppointments, syncLab, paused, db }) {
  if (!entry.appointmentsDone) {
    const result = await syncAppointments(entry.date);
    if (paused()) return "paused";
    if (result?.skippedRun) return "busy";
    if (!result?.complete || result.totalErrors) return "failed";
    await markAppointmentsCaughtUp(entry.date, db);
  }
  if (syncLab) {
    const result = await syncLab(entry.date).catch((e) => {
      error("Lab", `${entry.date}: ${e.message}`);
      return { unreachable: true };
    });
    if (result?.unreachable) return "postponed";
    if (!result) return "busy";
    if (result.errors) return "failed";
  }
  return "done";
}

export async function runHealthrayCatchup({
  syncAppointments = runSync,
  syncLab = labSyncEnabled() ? syncLabDay : null,
  paused = isPaused,
  db = pool,
} = {}) {
  if (inFlight || paused()) return null;
  inFlight = true;
  try {
    const { days } = await readMissedDays(db);
    const entry = days[0];
    if (!entry) return null;
    let outcome;
    try {
      outcome = await catchUpDay(entry, { syncAppointments, syncLab, paused, db });
    } catch (e) {
      outcome = e.healthrayBlocked || paused() ? "paused" : "failed";
      error("Day", `${entry.date}: ${e.message}`);
    }
    if (outcome === "done") await finishMissedDay(entry.date, db);
    if (outcome === "postponed") await postponeMissedDay(entry.date, db);
    if (outcome === "failed") await failMissedDay(entry.date, db);
    log(
      "Day",
      `${entry.date} ${outcome}, ${days.length - (outcome === "done" ? 1 : 0)} day(s) left`,
    );
    return { date: entry.date, outcome };
  } finally {
    inFlight = false;
  }
}
