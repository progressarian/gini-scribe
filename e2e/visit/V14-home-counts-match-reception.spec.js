import { test, expect } from "@playwright/test";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";

const DAY = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
const VISITS = [
  ["booked", CONSULTANTS.banshali],
  ["checked_in", CONSULTANTS.banshali],
  ["checked_in", CONSULTANTS.rahul],
  ["exited", CONSULTANTS.banshali],
  ["dispensed", CONSULTANTS.rahul],
  ["no_show", CONSULTANTS.rahul],
];
const patients = [];

const fromReception = ({ counts }) => ({
  total: counts.expected + counts.onFloor + counts.notComing,
  expected: counts.expected,
  onFloor: counts.onFloor - counts.onFloorLeft,
  done: counts.onFloorLeft,
  notComing: counts.notComing,
});

test.describe.serial("V14 home counts match the reception station", () => {
  test.beforeAll(async () => {
    for (const [status, doctor] of VISITS) {
      const patient = await buildPatient();
      patients.push(patient.id);
      const appointment = await one(
        `INSERT INTO appointments (patient_id, patient_name, appointment_date, doctor_name, doctor_id, visit_type, status, time_slot, booking_status)
         VALUES ($1, $2, $3::date, $4, $5, 'Follow Up', 'scheduled', '10 AM to 11 AM', 'booked') RETURNING id`,
        [patient.id, patient.name, DAY, doctor.name, doctor.id],
      );
      await query(
        `INSERT INTO giniflow_visits (patient_id, visit_date, appointment_id, current_status, assigned_doctor_id)
         VALUES ($1, $2::date, $3, $4, $5)`,
        [patient.id, DAY, appointment.id, status, doctor.id],
      );
    }
  });

  test.afterAll(async () => {
    await query(`DELETE FROM giniflow_visits WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM appointments WHERE patient_id = ANY($1)`, [patients]);
    await query(`DELETE FROM patients WHERE id = ANY($1)`, [patients]);
  });

  test("1. the whole hospital gets reception's own numbers", async () => {
    const api = await apiAs("reception");
    const arrivals = await (await api.get("/api/giniflow/stations/reception/arrivals")).json();
    await expect(async () => {
      const home = await (await api.get("/api/home-stats")).json();
      expect(home.date).toBe(arrivals.date);
      expect(home.stats).toEqual(fromReception(arrivals));
    }).toPass({ timeout: 15_000 });
    expect(fromReception(arrivals).done).toBeGreaterThanOrEqual(2);
    await api.dispose();
  });

  test("2. a consultant only gets their own patients", async () => {
    const api = await apiAs("banshali");
    const home = await (await api.get("/api/home-stats")).json();
    expect(home.scope).toBe("mine");
    expect(home.stats).toEqual({ total: 3, expected: 1, onFloor: 1, done: 1, notComing: 0 });
    await api.dispose();
  });

  test("3. the cards show those numbers", async ({ page }) => {
    const api = await apiAs("admin");
    const { stats } = await (await api.get("/api/home-stats")).json();
    await api.dispose();
    await loginAs(page, "admin");
    await page.goto("/");
    const done = page.getByRole("group", { name: "Done today" });
    await expect(done).toContainText(`${stats.done}${stats.onFloor} on the floor now`);
    await expect(page.getByRole("group", { name: "Total appointments" })).toContainText(
      `${stats.total}${stats.expected} not here yet`,
    );
  });
});
