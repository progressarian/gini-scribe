export const NOTIFICATION_CATEGORIES = [
  {
    value: "lab_report",
    label: "Lab reports",
    hint: "A report is ready to view",
    kinds: ["lab_report"],
  },
  {
    value: "lab_request",
    label: "Lab requests",
    hint: "A lab test or home collection is confirmed, moved or not possible",
    kinds: ["lab_request", "lab_date"],
    campaign: true,
  },
  {
    value: "booking",
    label: "Booking requests",
    hint: "A request made in the app is accepted, offered a time or declined",
    kinds: ["service_offer", "service_request", "service_date"],
  },
  {
    value: "appointment",
    label: "Appointments",
    hint: "Changes and reminders about hospital visits",
    kinds: ["visit_date", "self_booking"],
    campaign: true,
  },
  {
    value: "medicine",
    label: "Medicines",
    hint: "Dose change and refill decisions, and medicine reminders",
    kinds: ["dose_change", "refill"],
    campaign: true,
  },
  {
    value: "holiday",
    label: "Holidays and timings",
    hint: "The hospital is closed or its timings change",
    kinds: [],
    campaign: true,
  },
  {
    value: "offer",
    label: "Offers",
    hint: "Discounts and packages. Phones get an alert only if the patient turned it on",
    kinds: [],
    campaign: true,
    pushDefault: false,
  },
  {
    value: "general",
    label: "Hospital updates",
    hint: "Any other news from the hospital",
    kinds: [],
    campaign: true,
  },
];

export const NOTIFICATION_CATEGORY_VALUES = NOTIFICATION_CATEGORIES.map((c) => c.value);

export const CAMPAIGN_KIND = "campaign";
export const CAMPAIGN_CATEGORIES = NOTIFICATION_CATEGORIES.filter((c) => c.campaign);

const byValue = new Map(NOTIFICATION_CATEGORIES.map((c) => [c.value, c]));

export const categoryOfKind = (kind) =>
  NOTIFICATION_CATEGORIES.find((c) => c.kinds.includes(kind))?.value ?? "general";

export const categoryLabel = (value) => byValue.get(value)?.label ?? value;

export const pushDefault = (value) => byValue.get(value)?.pushDefault !== false;

export const pushAllowed = (value, choice) =>
  typeof choice === "boolean" ? choice : pushDefault(value);
