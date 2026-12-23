import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { buildPatient, countRows, unique } from "../helpers/builders.mjs";
import { one, query } from "../helpers/db.mjs";
import { CONSULTANTS } from "../fixtures/data.mjs";
import { assertTestDatabase } from "../setup/guard.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const { default: pool } = await import("../../server/config/db.js");
const { runAgentTool } = await import("../../server/services/agent/toolbox.js");
const requests = await import("../../server/services/patientApp/serviceRequests.js");

// Ask Gini's tools for the newest app: what a missed patient can book, doctors by
// department, notifications, refill status and bills. Every "open" tool only
// returns an action for the app to show; none of them writes a booking.
const doctor = CONSULTANTS.rahul;
const tag = unique("G183");
const NINE = "9 AM to 10 AM";
const TEN = "10 AM to 11 AM";
let admin;
let missed;
let regular;

const istDay = (offset = 0) =>
  new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "Asia/Kolkata",
  });
const openDay = (offset) => {
  for (let d = offset; ; d += 1) {
    const day = istDay(d);
    if (new Date(`${day}T00:00:00Z`).getUTCDay() !== 0) return day;
  }
};

const person = (label) =>
  buildPatient({
    name: `${label} ${tag}`,
    file_no: unique("G183F"),
    phone: `7${String(Math.random()).slice(2, 11)}`,
  });
const go = (patient, name, input = {}, appLevel = 2) =>
  runAgentTool(name, input, { pool, scribePatientId: patient.id, appLevel }, []);
const bookingsOf = (patient) =>
  countRows("appointments", "patient_id = $1 AND appointment_date > CURRENT_DATE", [patient.id]);

const cleanUp = async () => {
  await query(`DELETE FROM patient_notifications WHERE patient_id IN
                 (SELECT id FROM patients WHERE file_no LIKE 'G183F%')`);
  await query(`DELETE FROM payments WHERE bill_id IN (SELECT id FROM bills WHERE patient_id IN
                 (SELECT id FROM patients WHERE file_no LIKE 'G183F%'))`);
  await query(`DELETE FROM bills WHERE patient_id IN
                 (SELECT id FROM patients WHERE file_no LIKE 'G183F%')`);
  await query(`DELETE FROM giniflow_visits WHERE patient_id IN
                 (SELECT id FROM patients WHERE file_no LIKE 'G183F%')`);
  await query(`DELETE FROM app_service_requests WHERE patient_id IN
                 (SELECT id FROM patients WHERE file_no LIKE 'G183F%')`);
  await query(`DELETE FROM appointments WHERE file_no LIKE 'G183F%'`);
  await query(`DELETE FROM patients WHERE file_no LIKE 'G183F%'`);
  await query(
    `DELETE FROM doctor_slot_templates WHERE doctor_id = $1 AND effective_from > '2026-01-01'`,
    [doctor.id],
  );
};

test.describe.serial("G183 Ask Gini tools for the whole app", () => {
  test.beforeAll(async () => {
    await cleanUp();
    admin = await apiAs("admin");
    const saved = await admin.post(`/api/doctors/${doctor.id}/slot-templates`, {
      data: {
        effective_from: istDay(),
        template: {
          partialLast: "drop",
          hours: [1, 2, 3, 4, 5].map((weekday) => ({
            weekday,
            start: "09:00",
            end: "11:00",
            slotMinutes: 60,
            capNew: 1,
            capApp: 1,
          })),
          breaks: [],
          slotCaps: [],
        },
      },
    });
    expect(saved.status(), await saved.text()).toBe(201);
    missed = await person("Missed");
    regular = await person("Regular");
    await query(
      `INSERT INTO appointments (patient_id, patient_name, file_no, doctor_name, appointment_date,
                                 time_slot, visit_type, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'Follow-Up', 'no_show')`,
      [missed.id, missed.name, missed.file_no, doctor.name, istDay(-10), TEN],
    );
  });

  test.afterAll(async () => {
    await cleanUp();
    await admin.dispose();
  });

  test("a missed patient is told the doctor, free dates and free times", async () => {
    const first = (await go(missed, "get_self_booking")).result;
    expect(first.eligible).toBe(true);
    expect(first.default_doctor_id).toBe(doctor.id);
    expect(first.doctors).toEqual([
      expect.objectContaining({ doctor_id: doctor.id, name: doctor.name }),
    ]);
    expect(first.book_between).toEqual({ from: istDay(8), to: istDay(37) });

    const withDates = (await go(missed, "get_self_booking", { doctor_id: doctor.id })).result;
    const dates = withDates.free_dates.dates;
    expect(dates.length).toBeGreaterThan(15);
    expect(dates[0] >= istDay(8)).toBe(true);
    expect(dates.every((d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()))).toBe(true);

    const withTimes = (
      await go(missed, "get_self_booking", { doctor_id: doctor.id, date: dates[0] })
    ).result;
    expect(withTimes.free_times).toEqual({
      doctor_id: doctor.id,
      date: dates[0],
      times: [NINE, TEN],
    });
  });

  test("the booking screen opens filled and nothing is booked by the tool", async () => {
    const before = await bookingsOf(missed);
    const { dates } = (await go(missed, "get_self_booking", { doctor_id: doctor.id })).result
      .free_dates;
    const opened = await go(missed, "open_self_booking", {
      doctor_id: doctor.id,
      date: dates[1],
      time_slot: TEN,
    });
    expect(opened.action).toEqual({
      type: "open_self_booking",
      doctor_id: doctor.id,
      doctor_name: doctor.name,
      date: dates[1],
      time_slot: TEN,
    });
    expect(opened.result.note).toContain("Nothing is booked");
    expect((await go(missed, "open_self_booking")).action).toEqual({ type: "open_self_booking" });
    expect(await bookingsOf(missed)).toBe(before);

    // A day or time that is not free is refused, with no action for the app.
    const sunday = openDay(8).replace(/.*/, () => {
      for (let d = 8; ; d += 1)
        if (new Date(`${istDay(d)}T00:00:00Z`).getUTCDay() === 0) return istDay(d);
    });
    const closed = await go(missed, "open_self_booking", { doctor_id: doctor.id, date: sunday });
    expect(closed.action).toBeUndefined();
    expect(closed.result.error).toContain("not free");
    const noTime = await go(missed, "open_self_booking", {
      doctor_id: doctor.id,
      date: dates[1],
      time_slot: "3 PM to 4 PM",
    });
    expect(noTime.result.error).toContain("taken");
    const noDoctor = await go(missed, "open_self_booking", { doctor_id: 999999 });
    expect(noDoctor.result.error).toContain("not open for app booking");
  });

  test("a patient who has not missed a visit is not offered the screen", async () => {
    const read = (await go(regular, "get_self_booking")).result;
    expect(read.eligible).toBe(false);
    expect(read.doctors).toBeUndefined();
    const opened = await go(regular, "open_self_booking", { doctor_id: doctor.id });
    expect(opened.action).toBeUndefined();
    expect(opened.result.error).toBeTruthy();
    const dates = await go(regular, "get_self_booking", { doctor_id: doctor.id });
    expect(dates.result.eligible).toBe(false);
  });

  test("doctors are shown by department, then by doctor", async () => {
    const departments = (await go(regular, "show_booking_options", { category: "doctor" })).action
      .items;
    expect(departments).toHaveLength(11);
    expect(departments[0]).toMatchObject({
      service_id: "doctor",
      name: "Diabetes",
      detail: "Dr. Beant Kaur · Dr. Simranpreet Kaur",
    });
    expect(departments[0].department_id).toBeGreaterThan(0);

    const diabetes = (await go(regular, "show_booking_options", { department: "diabetes" })).action
      .items;
    expect(diabetes.map((d) => d.name)).toEqual([
      "Diabetes · Dr. Beant Kaur",
      "Diabetes · Dr. Simranpreet Kaur",
    ]);
    expect(diabetes[0].option_id).toBeGreaterThan(0);
    const byDoctor = (
      await go(regular, "show_booking_options", { department: "Dr. Deepak Chadha" })
    ).action.items;
    expect(byDoctor.map((d) => d.name)).toEqual([
      "Neurology · Dr. Iqbal Singh",
      "Neurology · Dr. Deepak Chadha",
    ]);
    const unknown = await go(regular, "show_booking_options", { department: "astrology" });
    expect(unknown.result.error).toContain("Departments: Diabetes");

    const options = (await go(regular, "get_booking_options", { category: "doctor" })).result;
    expect(options.services.map((s) => s.service_id)).toEqual(["doctor"]);
    expect(options.services[0].options).toHaveLength(16);

    const opened = await go(regular, "open_booking", {
      service_id: "doctor",
      option_id: diabetes[0].option_id,
      date: openDay(5),
    });
    expect(opened.action).toMatchObject({
      type: "open_booking",
      service_id: "doctor",
      option_id: diabetes[0].option_id,
      date: openDay(5),
    });
    expect(await countRows("app_service_requests", "patient_id = $1", [regular.id])).toBe(0);
  });

  test("an older app still gets the six specialties and no doctor list", async () => {
    const cards = (await go(regular, "show_booking_options", { category: "doctor" }, 1)).action
      .items;
    expect(cards.map((c) => c.service_id)).toEqual([
      "diabetes",
      "physician",
      "cardiology",
      "ortho",
      "chest",
      "gastro",
    ]);
    expect(cards.every((c) => c.department_id === undefined)).toBe(true);
    const refused = await go(regular, "open_booking", { service_id: "doctor" }, 1);
    expect(refused.result.error).toBeTruthy();
  });

  test("a request's new day opens the change sheet filled, only for its own patient", async () => {
    const made = await requests.createServiceRequest(regular.id, {
      serviceId: "physio",
      date: openDay(4),
    });
    const moved = await go(regular, "open_app_page", {
      page: "booking_request",
      request_id: made.id,
      date: openDay(9),
    });
    expect(moved.action).toEqual({
      type: "open_app_page",
      page: "booking_request",
      open_now: true,
      request_id: made.id,
      date: openDay(9),
    });
    const stored = await one(
      `SELECT requested_date::text AS day, new_date FROM app_service_requests WHERE id = $1`,
      [made.id],
    );
    expect(stored).toEqual({ day: openDay(4), new_date: null });
    const past = await go(regular, "open_app_page", {
      page: "booking_request",
      request_id: made.id,
      date: istDay(-1),
    });
    expect(past.result.error).toBeTruthy();
    const other = await go(missed, "open_app_page", {
      page: "booking_request",
      request_id: made.id,
    });
    expect(other.result.error).toContain("request_id");
  });

  test("notifications, refill status and bills are read for this patient only", async () => {
    await query(
      `INSERT INTO patient_notifications (patient_id, kind, category, title, message, read_at)
       VALUES ($1, 'lab_report', 'lab_report', 'Report ready', 'Your HbA1c report is ready.', NULL),
              ($1, 'visit_date', 'appointment', 'Visit moved', 'Your visit is on Monday.', NOW())`,
      [regular.id],
    );
    const notes = (await go(regular, "get_notifications")).result;
    expect(notes.unread).toBe(1);
    expect(notes.notifications.map((n) => [n.title, n.read]).sort()).toEqual([
      ["Report ready", false],
      ["Visit moved", true],
    ]);
    expect((await go(missed, "get_notifications")).result).toEqual({
      unread: 0,
      notifications: [],
    });

    const refill = await one(
      `INSERT INTO medication_refill_requests (patient_id, status, reject_reason)
       VALUES ($1, 'rejected', 'Prescription expired') RETURNING id`,
      [regular.id],
    );
    await query(
      `INSERT INTO medication_refill_request_items (request_id, medication_name, dose, quantity)
       VALUES ($1, 'Metformin', '500 mg', 2)`,
      [refill.id],
    );
    const refills = (await go(regular, "get_refill_status")).result.refill_requests;
    expect(refills).toHaveLength(1);
    expect(refills[0]).toMatchObject({
      status: "rejected",
      reason_if_rejected: "Prescription expired",
      medicines: [{ medicine: "Metformin", dose: "500 mg", quantity: 2 }],
    });
    expect((await go(missed, "get_refill_status")).result.refill_requests).toEqual([]);
    await query(`DELETE FROM medication_refill_requests WHERE id = $1`, [refill.id]);

    const visit = await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, DATE '2015-03-01')
       RETURNING id`,
      [regular.id],
    );
    await query(
      `INSERT INTO bills (patient_id, visit_id, bill_date, status, bill_no, series, fy, finalised_at,
                          actual_amount, patient_payable, paid_amount)
       VALUES ($1, $2, DATE '2026-11-02', 'final', $3, 'MAIN', '2026-27', NOW(), 1000, 1000, 400)`,
      [regular.id, visit.id, `G183/${tag}/1`],
    );
    const money = (await go(regular, "get_bills")).result;
    expect(money.total_due).toBe(600);
    expect(money.bills).toEqual([
      {
        bill_no: `G183/${tag}/1`,
        bill_date: "2026-11-02",
        pay_later: false,
        amount: 1000,
        paid: 400,
        due: 600,
      },
    ]);
    expect((await go(missed, "get_bills")).result).toEqual({
      currency: "INR",
      total_due: 0,
      bills: [],
    });
  });
});
