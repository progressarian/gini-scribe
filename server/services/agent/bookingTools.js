// Ask Gini's view of what the patient app offers: the booking services, the
// patient's own requests, lab status and next visit, plus the tools that open
// booking sheets, pages and files in the app. Opening is all they do: a request
// is only sent when the patient taps the button in the app.
import { SERVICES, checkServiceDate, listForPatient } from "../patientApp/serviceRequests.js";
import { catalogFor } from "../patientApp/serviceOptions.js";
import { labStatusFor } from "../patientApp/labStatus.js";
import { nextVisitFor } from "../patientApp/nextVisit.js";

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

const isHospitalPatient = (id) => Number.isInteger(id);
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

function pickServices({ category, service_ids: ids }) {
  if (Array.isArray(ids) && ids.length) return [...new Set(ids)].filter((id) => BOOKABLE[id]);
  return Object.keys(BOOKABLE).filter((id) => !category || BOOKABLE[id].category === category);
}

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
    services: pickServices(input).map((id) => ({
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
  if (!asked && !input.category)
    return show({ type: "show_booking_options", items: MENU }, "The main booking menu will show.");
  const ids = pickServices(input);
  if (!ids.length) return refuse("We do not offer that service in the app.");
  const catalog = await catalogOf(ctx);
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
  if (id === BLOOD_ID)
    return show(
      { type: "open_booking", service_id: id, name: BOOKABLE[id].name },
      "The blood test booking sheet will open.",
    );
  if (input.date) {
    try {
      checkServiceDate(input.date);
    } catch (e) {
      return refuse(e.message);
    }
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
  if (!APP_PAGES.includes(page)) return refuse("There is no such page.");
  const action = { type: "open_app_page", page, open_now: input.open_now === true };
  if (page === "booking_request") {
    if (!isHospitalPatient(ctx.scribePatientId)) return refuse("Use page='my_bookings'.");
    const { items } = await listForPatient(ctx.scribePatientId, ctx.pool);
    const request = items.find((r) => r.id === Number(input.request_id));
    if (!request) return refuse("Give a request_id from get_my_bookings.");
    action.request_id = request.id;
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

const READERS = {
  get_my_bookings: myBookings,
  get_lab_status: ({ pool, scribePatientId }) => labStatusFor(scribePatientId, pool),
  get_next_visit: nextVisit,
};

const OPENERS = {
  show_booking_options: showBookingOptions,
  open_booking: openBooking,
  open_app_page: openAppPage,
  open_document: openDocument,
};

export const isBookingTool = (name) =>
  name === "get_booking_options" || name in READERS || name in OPENERS;

export async function runBookingTool(name, input, ctx) {
  if (OPENERS[name]) return OPENERS[name](input, ctx);
  if (name === "get_booking_options") return { result: await bookingOptions(input, ctx) };
  if (!isHospitalPatient(ctx.scribePatientId)) return refuse(NOT_LINKED);
  return { result: await READERS[name](ctx) };
}
