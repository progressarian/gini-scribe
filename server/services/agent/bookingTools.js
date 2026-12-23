// Ask Gini's view of what the patient app offers: the booking services, the
// patient's own requests, lab status and next visit, plus the tools that open
// booking sheets, pages and files in the app. Opening is all they do: a request
// is only sent when the patient taps the button in the app. That rule holds for
// every tool here: Ask Gini fills the screen, the patient decides.
//
// Two app generations are served. ctx.appLevel 1 is the first set of popups;
// level 2 adds the missed-visit booking screen, doctors by department and
// popups that open already filled (see toolbox.js). An older app is never sent
// an action it cannot show.
import { SERVICES, checkServiceDate, listForPatient } from "../patientApp/serviceRequests.js";
import { catalogFor } from "../patientApp/serviceOptions.js";
import { labStatusFor } from "../patientApp/labStatus.js";
import { nextVisitFor } from "../patientApp/nextVisit.js";
import { daysFor, selfBookingFor, slotsFor } from "../patientApp/selfBooking.js";
import { listNotifications } from "../patientApp/notifications.js";
import { DUE_MONEY, DUE_OUTSTANDING } from "../billing/dues.js";

const BLOOD_ID = "blood";
const REFILL_ID = "refill";
const MAX_CARDS = 12;
const RECENT_BOOKINGS = 15;
const NOT_LINKED =
  "This patient uses the app without a Gini hospital file, so there are no hospital records to read.";

// Blood tests and refills have their own flows in the app, so they are not in
// SERVICES, but the patient still sees them as things to book.
const OWN_FLOW = {
  [BLOOD_ID]: { name: "Blood tests", category: "test" },
  [REFILL_ID]: { name: "Medicine refill", category: "medicine" },
};
const BOOKABLE = { ...SERVICES, ...OWN_FLOW };
// A doctor is asked for in one of two ways. "doctor" is the department and
// doctor list staff keep at /settings/app; the six specialty ids are what was
// offered before that list existed. Only one of the two is shown at a time:
// the list when the app can show it (level 2) and it has doctors, else the
// specialties.
const DOCTOR_ID = "doctor";
const SPECIALTY_IDS = Object.keys(SERVICES).filter(
  (id) => id !== DOCTOR_ID && SERVICES[id].category === "doctor",
);
const MAX_NOTIFICATIONS = 10;
const MAX_REFILLS = 5;
const MAX_BILLS = 10;
const MAX_TESTS = 10;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CATEGORIES = ["doctor", "test", "therapy"];
const MENU = [
  { category: "doctor", name: "Doctors" },
  { category: "test", name: "Tests and scans" },
  { category: "therapy", name: "Therapy and home care" },
  { service_id: BLOOD_ID, name: OWN_FLOW[BLOOD_ID].name },
  { service_id: REFILL_ID, name: OWN_FLOW[REFILL_ID].name },
];

export const APP_PAGES = [
  "appointments",
  "change_visit_date",
  "my_bookings",
  "booking_request",
  "medicines",
  "prescriptions",
  "reports",
  "results",
  "progress",
  "care_team",
  "notifications",
  "profile",
];

const NO_INPUT = { type: "object", properties: {} };
const SERVICE_ID = { type: "string", enum: Object.keys(BOOKABLE) };
const SERVICE_IDS = {
  type: "array",
  items: SERVICE_ID,
  description:
    "xray, mri, ct, ultrasound, machine (ECG, TMT, ABI, VPT, Fundus), blood, physio, diet, homecare, refill, or a doctor: diabetes, physician (general), cardiology, ortho, chest, gastro.",
};

export const BOOKING_READ_TOOLS = [
  {
    name: "get_booking_options",
    description:
      "What Gini offers for booking: services with their types, option ids and this patient's price in rupees. price null means the team confirms the price. Use for price questions, or to find an option_id before open_booking.",
    input_schema: {
      type: "object",
      properties: {
        service_ids: SERVICE_IDS,
        category: { type: "string", enum: CATEGORIES },
      },
    },
  },
  {
    name: "get_my_bookings",
    description:
      "Booking requests this patient made in the app, newest first, with status, date, doctor, time and any slot the team has offered. Hospital visits are in get_next_visit and get_appointments.",
    input_schema: NO_INPUT,
  },
  {
    name: "get_lab_status",
    description:
      "Where the patient's recent lab tests stand (booked, sample collected, processing, ready), with document_id when the report can be opened, and home collection requests.",
    input_schema: NO_INPUT,
  },
  {
    name: "get_next_visit",
    description:
      "The patient's next hospital visit: date, time, doctor, the tests the doctor asked for before it with prices, and current offers or discounts.",
    input_schema: NO_INPUT,
  },
];

// Read tools every app version gets: they only add facts to the reply.
export const ACCOUNT_READ_TOOLS = [
  {
    name: "get_notifications",
    description:
      "The patient's latest app notifications (booking answers, lab updates, offers, messages from the hospital), newest first, with how many are unread.",
    input_schema: NO_INPUT,
  },
  {
    name: "get_refill_status",
    description:
      "The patient's recent medicine refill requests: medicines, when asked, and status (pending, approved, fulfilled, rejected with the reason).",
    input_schema: NO_INPUT,
  },
  {
    name: "get_bills",
    description:
      "The patient's recent hospital bills in rupees: date, bill number, amount, paid and still due, plus the total due. Read only. You cannot take a payment or change a bill.",
    input_schema: NO_INPUT,
  },
];

const SELF_BOOKING_READ = {
  name: "get_self_booking",
  description:
    "For a patient who missed a visit: whether they can book a new one themselves in the app, with which doctors (the last doctor is default_doctor_id) and from which date. Give doctor_id to get that doctor's free dates, and doctor_id with date to get the free times. eligible false means the screen is not offered: use the normal booking tools.",
  input_schema: {
    type: "object",
    properties: {
      doctor_id: { type: "integer", description: "From this tool's doctors list." },
      date: { type: "string", description: "YYYY-MM-DD, one of the doctor's free dates." },
    },
  },
};

const SELF_BOOKING_OPEN = {
  name: "open_self_booking",
  description:
    "Open the Book appointment screen for a patient who missed a visit, filled with the doctor, date and time you give. Only values from get_self_booking this turn. The patient reviews, can change anything, and taps Confirm: nothing is booked by you.",
  input_schema: {
    type: "object",
    properties: {
      doctor_id: { type: "integer" },
      date: { type: "string", description: "YYYY-MM-DD" },
      time_slot: { type: "string", description: "Exactly as get_self_booking returned it." },
    },
  },
};

export const APP_TOOLS = [
  {
    name: "show_booking_options",
    description:
      "Show booking cards under your reply. No arguments: the main menu. category: every service of that kind. One service_id: each type of that service with its price. Several service_ids: those services. The patient taps a card to continue.",
    input_schema: {
      type: "object",
      properties: {
        category: { type: "string", enum: CATEGORIES },
        service_ids: SERVICE_IDS,
      },
    },
  },
  {
    name: "open_booking",
    description:
      "Open the booking sheet for one service over the chat. The patient reviews it and taps to send the request. Give option_id and date only when known.",
    input_schema: {
      type: "object",
      properties: {
        service_id: SERVICE_ID,
        option_id: { type: "integer", description: "From get_booking_options." },
        date: {
          type: "string",
          description: "YYYY-MM-DD, the day the patient asked for. From tomorrow, never a Sunday.",
        },
      },
      required: ["service_id"],
    },
  },
  {
    name: "open_app_page",
    description: "Link to a page of the app under your reply, or go there at once with open_now.",
    input_schema: {
      type: "object",
      properties: {
        page: { type: "string", enum: APP_PAGES },
        request_id: {
          type: "integer",
          description: "Needed for page='booking_request': the id from get_my_bookings.",
        },
        open_now: { type: "boolean" },
      },
      required: ["page"],
    },
  },
  {
    name: "open_document",
    description:
      "Open one of the patient's files (prescription or report) over the chat. document_id comes from get_prescriptions or get_lab_status.",
    input_schema: {
      type: "object",
      properties: { document_id: { type: "integer" } },
      required: ["document_id"],
    },
  },
];

export const APP_PAGES_V2 = [...APP_PAGES, "book", "notification_settings"];

const withProps = (tool, description, extra) => ({
  ...tool,
  description,
  input_schema: {
    ...tool.input_schema,
    properties: { ...tool.input_schema.properties, ...extra },
  },
});
const toolNamed = (name) => APP_TOOLS.find((t) => t.name === name);

// The same four popups for a level 2 app, with the fields that fill them in,
// plus the missed-visit screen.
export const APP_TOOLS_V2 = [
  withProps(
    toolNamed("show_booking_options"),
    "Show booking cards under your reply. No arguments: the main menu. category: every service of that kind; for 'doctor' the departments. department: the doctors of that department (or the department of the doctor you name). One service_id: each type of that service with its price. Several service_ids: those services. The patient taps a card to continue.",
    {
      department: {
        type: "string",
        description: "A department or doctor name, e.g. 'Diabetes', 'Neurology', 'Dr. Beant Kaur'.",
      },
    },
  ),
  withProps(
    toolNamed("open_booking"),
    "Open the booking sheet for one service over the chat, filled with what the patient told you. The patient reviews it, can change it, and taps to send the request. For a doctor use service_id 'doctor' with the doctor's option_id. For service_id 'blood' you may give date and tests.",
    {
      tests: {
        type: "array",
        items: { type: "string" },
        description: "Only for service_id 'blood': test names the patient asked for.",
      },
    },
  ),
  withProps(
    { ...toolNamed("open_app_page") },
    "Link to a page of the app under your reply, or go there at once with open_now. For page='booking_request' with date, the change-date sheet opens filled with that date for the patient to confirm.",
    {
      page: { type: "string", enum: APP_PAGES_V2 },
      date: {
        type: "string",
        description:
          "YYYY-MM-DD. Only with page='booking_request': the new day the patient wants for that request.",
      },
    },
  ),
  toolNamed("open_document"),
  SELF_BOOKING_OPEN,
];

export const BOOKING_READ_TOOLS_V2 = [SELF_BOOKING_READ];

const isHospitalPatient = (id) => Number.isInteger(id);
const canFill = (ctx) => Number(ctx.appLevel) >= 2;
const refuse = (error) => ({ result: { error } });
const show = (action, note) => ({
  result: { status: "queued_for_client", note },
  action,
  answersNow: true,
});
const priceOf = (value) => (value > 0 ? value : null);

const leavesOf = (options = []) =>
  options.flatMap((o) =>
    o.plan === "group" ? o.children.map((c) => ({ ...c, group: o.name })) : [{ ...o, group: null }],
  );

const catalogOf = ({ pool, scribePatientId }) =>
  isHospitalPatient(scribePatientId) ? catalogFor(scribePatientId, pool) : {};

const optionName = (o) => (o.group ? `${o.group} · ${o.name}` : o.name);

const departmentsOf = (catalog) =>
  (catalog[DOCTOR_ID] || []).filter((o) => o.plan === "group" && o.children?.length);

const doctorsListed = (ctx, catalog) => canFill(ctx) && departmentsOf(catalog).length > 0;

// listed: the department and doctor list is in use, so the specialty ids give
// way to "doctor"; otherwise "doctor" is left out.
function pickServices({ category, service_ids: ids }, listed = false) {
  const shown = (id) => (listed ? !SPECIALTY_IDS.includes(id) : id !== DOCTOR_ID);
  if (Array.isArray(ids) && ids.length) {
    const asked = ids.map((id) => (listed && SPECIALTY_IDS.includes(id) ? DOCTOR_ID : id));
    return [...new Set(asked)].filter((id) => BOOKABLE[id] && shown(id));
  }
  return Object.keys(BOOKABLE).filter(
    (id) => shown(id) && (!category || BOOKABLE[id].category === category),
  );
}

const plain = (text) =>
  String(text || "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

// The department a name points at: the department itself, or the one a named
// doctor sits in.
function departmentNamed(departments, name) {
  const asked = plain(name);
  if (!asked) return null;
  return (
    departments.find((d) => plain(d.name) === asked) ||
    departments.find((d) => plain(d.name).includes(asked) || asked.includes(plain(d.name))) ||
    departments.find((d) =>
      d.children.some((c) => plain(c.name).includes(asked.replace(/^dr/, ""))),
    ) ||
    null
  );
}

const departmentCard = (d) => ({
  service_id: DOCTOR_ID,
  department_id: d.id,
  name: d.name,
  detail: d.children.map((c) => c.name).join(" · "),
  price: null,
  from: false,
});

const serviceCard = (id, leaves) => {
  const prices = leaves.map((o) => priceOf(o.price)).filter(Boolean);
  return {
    service_id: id,
    name: BOOKABLE[id].name,
    price: prices.length ? Math.min(...prices) : null,
    from: prices.length > 0,
  };
};

const optionCard = (id, o) => ({
  service_id: id,
  option_id: o.id,
  name: optionName(o),
  detail: o.description || null,
  price: priceOf(o.price),
  from: false,
});

async function bookingOptions(input, ctx) {
  const catalog = await catalogOf(ctx);
  return {
    services: pickServices(input, doctorsListed(ctx, catalog)).map((id) => ({
      service_id: id,
      name: BOOKABLE[id].name,
      category: BOOKABLE[id].category,
      options: leavesOf(catalog[id]).map((o) => ({
        option_id: o.id,
        name: optionName(o),
        description: o.description,
        plan: o.plan,
        sessions: o.sessions,
        price: priceOf(o.price),
      })),
    })),
  };
}

async function showBookingOptions(input, ctx) {
  const asked = Array.isArray(input.service_ids) && input.service_ids.length > 0;
  const department = canFill(ctx) ? input.department : null;
  if (!asked && !input.category && !department)
    return show({ type: "show_booking_options", items: MENU }, "The main booking menu will show.");
  const catalog = await catalogOf(ctx);
  const listed = doctorsListed(ctx, catalog);
  const ids = pickServices(input, listed);
  if (!ids.length) return refuse("We do not offer that service in the app.");
  // Doctors are shown department first, then the doctors of one department.
  if (listed && (department || (ids.length === 1 && ids[0] === DOCTOR_ID))) {
    const departments = departmentsOf(catalog);
    const found = department ? departmentNamed(departments, department) : null;
    if (department && !found)
      return refuse(
        `No department or doctor matches that. Departments: ${departments.map((d) => d.name).join(", ")}.`,
      );
    const items = found
      ? found.children.map((c) => optionCard(DOCTOR_ID, { ...c, group: found.name }))
      : departments.map(departmentCard);
    return show(
      { type: "show_booking_options", items: items.slice(0, MAX_CARDS) },
      `Cards will show: ${items.map((i) => i.name).join(", ")}.`,
    );
  }
  const single = ids.length === 1 ? leavesOf(catalog[ids[0]]) : [];
  const cards = single.length
    ? single.map((o) => optionCard(ids[0], o))
    : ids.map((id) => serviceCard(id, leavesOf(catalog[id])));
  const items = cards.slice(0, MAX_CARDS);
  // A long list ends with a card that opens the full service.
  if (cards.length > MAX_CARDS && single.length)
    items.push({ ...serviceCard(ids[0], []), more: cards.length - MAX_CARDS });
  return show(
    { type: "show_booking_options", items },
    `Cards will show: ${items.map((i) => i.name).join(", ")}.`,
  );
}

async function openBooking(input, ctx) {
  const id = input.service_id;
  if (!BOOKABLE[id]) return refuse("We do not offer that service in the app.");
  if (id === REFILL_ID) return refuse("Use propose_refill for medicines.");
  if (id === DOCTOR_ID && !canFill(ctx))
    return refuse(
      "Use one of the doctor specialties: diabetes, physician, cardiology, ortho, chest, gastro.",
    );
  if (input.date) {
    try {
      checkServiceDate(input.date);
    } catch (e) {
      return refuse(e.message);
    }
  }
  if (id === BLOOD_ID) {
    const action = { type: "open_booking", service_id: id, name: BOOKABLE[id].name };
    if (canFill(ctx)) {
      const tests = (Array.isArray(input.tests) ? input.tests : [])
        .map((t) =>
          String(t || "")
            .trim()
            .slice(0, 80),
        )
        .filter(Boolean)
        .slice(0, MAX_TESTS);
      if (input.date) action.date = input.date;
      if (tests.length) action.tests = tests;
    }
    return show(
      action,
      "The blood test booking sheet will open. Nothing is sent until the patient taps the button.",
    );
  }
  let option = null;
  if (input.option_id != null) {
    option = leavesOf((await catalogOf(ctx))[id]).find((o) => o.id === Number(input.option_id));
    if (!option) return refuse("That option_id is not in this service. Use get_booking_options.");
  }
  if (isHospitalPatient(ctx.scribePatientId)) {
    const { items } = await listForPatient(ctx.scribePatientId, ctx.pool);
    const waiting = items.find(
      (r) =>
        r.status === "pending" &&
        r.service_id === id &&
        (r.option_id ?? null) === (option?.id ?? null),
    );
    // Without an option chosen the patient may still pick a different type.
    if (waiting && (option || waiting.option_id == null))
      return refuse(
        `The patient already asked for this for ${waiting.requested_date} and it is waiting for the team (request_id ${waiting.id}). Use open_app_page page='booking_request' to view it or change its date.`,
      );
  }
  return show(
    {
      type: "open_booking",
      service_id: id,
      name: BOOKABLE[id].name,
      option_id: option?.id ?? null,
      date: input.date || null,
    },
    "The booking sheet will open. Nothing is sent until the patient taps the button.",
  );
}

async function openAppPage(input, ctx) {
  const { page } = input;
  if (!(canFill(ctx) ? APP_PAGES_V2 : APP_PAGES).includes(page))
    return refuse("There is no such page.");
  const action = { type: "open_app_page", page, open_now: input.open_now === true };
  if (page === "booking_request") {
    if (!isHospitalPatient(ctx.scribePatientId)) return refuse("Use page='my_bookings'.");
    const { items } = await listForPatient(ctx.scribePatientId, ctx.pool);
    const request = items.find((r) => r.id === Number(input.request_id));
    if (!request) return refuse("Give a request_id from get_my_bookings.");
    action.request_id = request.id;
    if (canFill(ctx) && input.date) {
      try {
        checkServiceDate(input.date);
      } catch (e) {
        return refuse(e.message);
      }
      // The change-date sheet opens with this day; the patient sends it.
      action.date = input.date;
      action.open_now = true;
    }
  }
  return show(
    action,
    action.open_now ? "The page will open." : "A button to the page will show under your reply.",
  );
}

async function openDocument(input, { pool, scribePatientId }) {
  if (!isHospitalPatient(scribePatientId)) return refuse(NOT_LINKED);
  const { rows } = await pool.query(
    `SELECT id, doc_type, title, doc_date FROM documents WHERE id = $1 AND patient_id = $2`,
    [Number(input.document_id) || 0, scribePatientId],
  );
  if (!rows.length) return refuse("That file was not found for this patient.");
  const doc = rows[0];
  return show(
    {
      type: "open_document",
      document_id: doc.id,
      title: doc.title || null,
      doc_type: doc.doc_type || "other",
      doc_date: doc.doc_date || null,
    },
    "The file will open over the chat.",
  );
}

async function myBookings({ pool, scribePatientId }) {
  const { items } = await listForPatient(scribePatientId, pool);
  return {
    bookings: items.slice(0, RECENT_BOOKINGS).map((r) => ({
      request_id: r.id,
      service: r.service_name,
      option: r.option_name,
      status: r.status === "pending" ? "waiting for the team" : r.status,
      requested_date: r.requested_date,
      end_date: r.end_date,
      booked_date: r.booked_date,
      asked_to_move_to: r.new_date,
      doctor: r.doctor_name,
      time: r.time_slot,
      price: r.quoted_price,
      note_from_team: r.review_note || r.change_note,
      offered_slot: r.offer && {
        date: r.offer.date,
        time: r.offer.time_slot,
        doctor: r.offer.doctor_name,
        status: r.offer.status === "waiting" ? "waiting for the patient to accept" : r.offer.status,
      },
    })),
  };
}

async function nextVisit({ pool, scribePatientId }) {
  const v = await nextVisitFor(scribePatientId, pool);
  return {
    today: v.today,
    appointment: v.appointment,
    last_visit_date: v.last_visit_date,
    tests_before_visit: v.ordered_tests,
    test_request: v.existing_request,
    offers: v.offers,
    lab_collection: v.lab_collection,
  };
}

const reasonOf = (e) =>
  refuse(e?.status && e.status < 500 ? e.message : "This is not available right now.");

const NOT_OFFERED = {
  has_upcoming: "The patient already has a visit booked.",
  not_missed: "The patient has not missed a visit, so the self-booking screen is not offered.",
  no_places: "No doctor has app booking places free right now.",
};

// What a missed patient can book themselves. Narrowing by doctor, then by date,
// reads the same availability the booking screen shows.
async function selfBooking(input, { pool, scribePatientId }) {
  const offer = await selfBookingFor(scribePatientId, pool);
  if (!offer.eligible)
    return {
      eligible: false,
      why: NOT_OFFERED[offer.reason] || "The self-booking screen is not offered to this patient.",
    };
  const result = {
    eligible: true,
    missed_date: offer.missed_date,
    book_between: offer.window,
    default_doctor_id: offer.default_doctor_id,
    doctors: offer.doctors.map((d) => ({
      doctor_id: d.id,
      name: d.name,
      specialty: d.specialty,
      first_free_date: d.first_date,
      free_days: d.open_days,
    })),
  };
  if (input.doctor_id == null) return result;
  const days = await daysFor(scribePatientId, input.doctor_id, pool);
  result.free_dates = { doctor_id: days.doctor_id, dates: days.days.map((d) => d.date) };
  if (!input.date) return result;
  if (!DAY.test(input.date)) return { ...result, error: "Give the date as YYYY-MM-DD." };
  const slots = await slotsFor(scribePatientId, input.doctor_id, input.date, pool);
  result.free_times = {
    doctor_id: slots.doctor_id,
    date: slots.date,
    times: slots.slots.filter((s) => s.places_left > 0).map((s) => s.time_slot),
  };
  return result;
}

// Checks the filled values are still free, so the screen never opens on a
// doctor, day or time the patient cannot have.
async function openSelfBooking(input, ctx) {
  const { pool, scribePatientId } = ctx;
  if (!isHospitalPatient(scribePatientId)) return refuse(NOT_LINKED);
  try {
    const offer = await selfBookingFor(scribePatientId, pool);
    if (!offer.eligible)
      return refuse(
        NOT_OFFERED[offer.reason] || "The self-booking screen is not offered to this patient.",
      );
    const action = { type: "open_self_booking" };
    if (input.doctor_id != null) {
      const doctor = offer.doctors.find((d) => d.id === Number(input.doctor_id));
      if (!doctor) return refuse("That doctor is not open for app booking. Use get_self_booking.");
      action.doctor_id = doctor.id;
      action.doctor_name = doctor.name;
      if (input.date) {
        const days = await daysFor(scribePatientId, doctor.id, pool);
        if (!days.days.some((d) => d.date === input.date))
          return refuse("That date is not free for this doctor. Use get_self_booking for dates.");
        action.date = input.date;
        if (input.time_slot) {
          const { slots } = await slotsFor(scribePatientId, doctor.id, input.date, pool);
          const slot = slots.find((s) => s.time_slot === input.time_slot);
          if (!slot || slot.places_left <= 0)
            return refuse("That time is taken. Use get_self_booking for the free times.");
          action.time_slot = slot.time_slot;
        }
      }
    }
    return show(
      action,
      "The Book appointment screen will open filled. Nothing is booked until the patient taps Confirm.",
    );
  } catch (e) {
    return reasonOf(e);
  }
}

async function notifications({ pool, scribePatientId }) {
  const { items, unread } = await listNotifications(scribePatientId, {}, pool);
  return {
    unread,
    notifications: items.slice(0, MAX_NOTIFICATIONS).map((n) => ({
      title: n.title,
      message: n.message,
      about: n.category,
      at: n.created_at,
      read: n.status === "read",
    })),
  };
}

async function refillStatus({ pool, scribePatientId }) {
  const { rows } = await pool.query(
    `SELECT r.id, r.status, r.reject_reason, r.requested_at, r.status_updated_at,
            COALESCE((SELECT jsonb_agg(jsonb_build_object(
                               'medicine', i.medication_name, 'dose', i.dose,
                               'quantity', i.quantity) ORDER BY i.medication_name)
                        FROM medication_refill_request_items i WHERE i.request_id = r.id),
                     '[]'::jsonb) AS medicines
       FROM medication_refill_requests r
      WHERE r.patient_id = $1
      ORDER BY r.requested_at DESC
      LIMIT ${MAX_REFILLS}`,
    [scribePatientId],
  );
  return {
    refill_requests: rows.map((r) => ({
      status: r.status,
      asked_on: r.requested_at,
      updated_on: r.status_updated_at,
      reason_if_rejected: r.reject_reason,
      medicines: r.medicines,
    })),
  };
}

// Final invoices only, with what is still owed worked out the way the billing
// desk's dues list does (credit notes and refunds taken off).
async function bills({ pool, scribePatientId }) {
  const { rows } = await pool.query(
    `SELECT b.bill_no, b.bill_date::text AS bill_date, b.pay_later,
            GREATEST(b.patient_payable - m.credited, 0)::float8 AS amount,
            (b.paid_amount - m.refunded)::float8 AS paid,
            GREATEST(${DUE_OUTSTANDING}, 0)::float8 AS due
       FROM bills b
       ${DUE_MONEY}
      WHERE b.patient_id = $1 AND b.status = 'final' AND b.bill_type = 'invoice'
      ORDER BY b.bill_date DESC, b.created_at DESC
      LIMIT ${MAX_BILLS}`,
    [scribePatientId],
  );
  const { rows: total } = await pool.query(
    `SELECT COALESCE(SUM(GREATEST(${DUE_OUTSTANDING}, 0)), 0)::float8 AS due
       FROM bills b
       ${DUE_MONEY}
      WHERE b.patient_id = $1 AND b.status = 'final' AND b.bill_type = 'invoice'`,
    [scribePatientId],
  );
  return { currency: "INR", total_due: total[0].due, bills: rows };
}

const READERS = {
  get_notifications: notifications,
  get_refill_status: refillStatus,
  get_bills: bills,
  get_self_booking: (ctx, input) => selfBooking(input, ctx),
  get_my_bookings: myBookings,
  get_lab_status: ({ pool, scribePatientId }) => labStatusFor(scribePatientId, pool),
  get_next_visit: nextVisit,
};

const OPENERS = {
  show_booking_options: showBookingOptions,
  open_booking: openBooking,
  open_app_page: openAppPage,
  open_document: openDocument,
  open_self_booking: openSelfBooking,
};

export const isBookingTool = (name) =>
  name === "get_booking_options" || name in READERS || name in OPENERS;

export async function runBookingTool(name, input, ctx) {
  if (OPENERS[name]) return OPENERS[name](input, ctx);
  if (name === "get_booking_options") return { result: await bookingOptions(input, ctx) };
  if (!isHospitalPatient(ctx.scribePatientId)) return refuse(NOT_LINKED);
  try {
    return { result: await READERS[name](ctx, input || {}) };
  } catch (e) {
    if (e?.status && e.status < 500) return reasonOf(e);
    throw e;
  }
}
