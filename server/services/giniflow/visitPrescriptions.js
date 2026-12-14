import pool from "../../config/db.js";
import { atSide, currentSide } from "./consultScope.js";
import { consultMedicines, itemKey } from "./consultMedicines.js";
import { consultsForVisits, consultsOf } from "./visitConsults.js";
import { buildCard } from "./medicineCard.js";
import { buildCounsellingNote } from "./counsellingNote.js";
import { printStateOf, rxForVisit } from "./printRx.js";
import { onlineConsultView } from "./visitDates.js";

const SIDES = ["chief", "sd"];

const visibleSides = () => (currentSide() ? [currentSide()] : SIDES);

const iso = (value) => (value ? new Date(value).toISOString() : null);

export const doctorNamesOf = (pair) => SIDES.map((side) => pair[side].doctor_name).join(" & ");

export async function doctorNamesByVisit(db, visitIds) {
  const pairs = await consultsForVisits(db, visitIds.filter(Boolean));
  return new Map([...pairs].map(([visitId, pair]) => [visitId, doctorNamesOf(pair)]));
}

async function statesOf(db, visitId, pair) {
  const states = [];
  for (const side of visibleSides()) {
    const consult = pair[side];
    states.push({
      side,
      consultId: consult.id,
      doctorId: consult.doctor_id,
      doctorName: consult.doctor_name,
      done: consult.status === "done",
      amendedAt: iso(consult.amended_at),
      ...printStateOf(await atSide(side, () => rxForVisit(visitId, db))),
    });
  }
  return states;
}

export async function prescriptionStatesByVisit(db, visitIds) {
  const pairs = await consultsForVisits(db, visitIds);
  const states = new Map();
  for (const [visitId, pair] of pairs) states.set(visitId, await statesOf(db, visitId, pair));
  return states;
}

const visitDatesOf = async (db, visitId, consultId) => {
  const { rows } = await db.query(
    `SELECT next_visit_date::text AS next_visit_date, next_visit_interval, lab_at_gini,
            lab_test_date::text AS lab_test_date,
            online_consult_date::text AS online_consult_date, online_consult_note
       FROM giniflow_care_plans WHERE visit_id = $1 AND consult_id = $2`,
    [visitId, consultId],
  );
  const plan = rows[0] ?? {};
  return {
    nextVisitDate: plan.next_visit_date || "",
    nextVisitInterval: plan.next_visit_interval || "",
    labAtGini: plan.lab_at_gini ?? null,
    labTestDate: plan.lab_test_date || "",
    onlineConsult: onlineConsultView(plan),
  };
};

const sameText = (a, b) =>
  String(a ?? "")
    .trim()
    .toLowerCase() ===
  String(b ?? "")
    .trim()
    .toLowerCase();

const otherVersion = (item, mine, doctorName) => ({
  doctorName,
  dose: item.dose,
  frequency: item.frequency,
  timing: item.timing,
  changeType: item.change_type,
  differs: ["dose", "frequency", "timing"].some((field) => !sameText(item[field], mine[field])),
});

async function detailOf(db, { visitId, patientId }, state, others) {
  const items = await consultMedicines(db, state.consultId);
  const ownByName = new Map(items.map((i) => [i.medicine_name, i]));
  const alsoBy = (item) => {
    const hit = item && others.items.get(itemKey(item));
    return hit ? otherVersion(hit, item, others.doctorName) : null;
  };
  const card = await atSide(state.side, () => buildCard(patientId, db, { visitId }));
  const groups = card.groups.map((group) => ({
    ...group,
    medicines: group.medicines.map((m) => ({
      ...m,
      alsoBy: m.external ? null : alsoBy(ownByName.get(m.name)),
    })),
  }));
  const stopped = items
    .filter((i) => i.change_type === "stopped")
    .map((i) => ({
      medicationId: i.source_medication_id,
      name: i.medicine_name,
      dose: i.dose,
      previousDose: i.previous_dose,
      stopReason: i.stop_reason,
      changeType: "stopped",
      stillGivenBy: alsoBy(i)?.doctorName ?? null,
    }));
  return {
    ...state,
    card: { ...card, groups },
    stopped,
    counselling: buildCounsellingNote([
      ...groups.flatMap((g) => g.medicines),
      ...stopped.filter((m) => !m.stillGivenBy),
    ]),
    visitDates: await visitDatesOf(db, visitId, state.consultId),
  };
}

const otherItems = async (db, pair, side) => {
  const other = pair[side === "chief" ? "sd" : "chief"];
  if (currentSide() || other.status !== "done") return { doctorName: null, items: new Map() };
  const items = await consultMedicines(db, other.id);
  return {
    doctorName: other.doctor_name,
    items: new Map(items.filter((i) => i.change_type !== "stopped").map((i) => [itemKey(i), i])),
  };
};

export async function visitPrescriptions({ visitId, patientId }, db = pool) {
  const pair = await consultsOf(db, visitId);
  if (!pair) return [];
  const prescriptions = [];
  for (const state of await statesOf(db, visitId, pair)) {
    prescriptions.push(
      state.done
        ? await detailOf(db, { visitId, patientId }, state, await otherItems(db, pair, state.side))
        : { ...state, card: null, stopped: [], counselling: null, visitDates: null },
    );
  }
  return prescriptions;
}

export const latestAmendment = (prescriptions) =>
  prescriptions
    .map((p) => p.amendedAt)
    .filter(Boolean)
    .sort()
    .at(-1) ?? null;

const SECTION_LABELS = {
  both: "Prescribed by both doctors",
  other: "Other medicines",
  external: "From outside Gini",
};

export function sectionsByDoctor(groups, prescriptions) {
  const versions = prescriptions.flatMap((p) =>
    (p.card?.groups ?? [])
      .flatMap((g) => g.medicines)
      .filter((m) => !m.external && m.medicationId)
      .map((m) => ({ ...m, side: p.side, doctorName: p.doctorName })),
  );
  const sections = new Map(
    [...prescriptions.map((p) => p.side), "both", "other", "external"].map((key) => [key, []]),
  );
  for (const medicine of groups.flatMap((g) => g.medicines)) {
    const by = versions.filter((v) => v.medicationId === medicine.medicationId);
    const key = medicine.external ? "external" : by.length > 1 ? "both" : (by[0]?.side ?? "other");
    sections.get(key).push({
      ...medicine,
      prescribedBy: by.map(({ doctorName, dose, frequency, timing }) => ({
        doctorName,
        dose,
        frequency,
        timing,
      })),
      doseDiffers:
        by.length > 1 &&
        ["dose", "frequency", "timing"].some((field) => !sameText(by[0][field], by[1][field])),
    });
  }
  const doctorOf = new Map(prescriptions.map((p) => [p.side, p.doctorName]));
  return [...sections]
    .filter(([, medicines]) => medicines.length)
    .map(([key, medicines]) => ({
      key,
      label: doctorOf.get(key) ?? SECTION_LABELS[key],
      timeLabel: null,
      medicines,
    }));
}
