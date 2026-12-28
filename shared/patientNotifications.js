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
    page: "reports",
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
    page: "appointments",
  },
  {
    value: "medicine",
    label: "Medicines",
    hint: "New prescriptions, dose change and refill decisions, and medicine reminders",
    kinds: ["dose_change", "refill", "prescription", "prescription_update"],
    campaign: true,
    page: "medicines",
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
    page: "book",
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

// Pages of the patient app a message can open. The app keeps the same list
// (myhealthgenie src/utils/notifications.ts) and falls back to the category's
// page for a value it does not know, so add a page there first.
export const APP_PAGES = [
  { value: "home", label: "Home" },
  { value: "notifications", label: "Notifications" },
  { value: "appointments", label: "Appointments" },
  { value: "book", label: "Book care" },
  { value: "labTests", label: "Book lab tests" },
  { value: "bookings", label: "My bookings" },
  { value: "medicines", label: "Medicines" },
  { value: "prescriptions", label: "Prescriptions" },
  { value: "reports", label: "Lab reports" },
  { value: "results", label: "All results" },
  { value: "progress", label: "Health progress" },
  { value: "team", label: "Care team chat" },
];

export const APP_PAGE_VALUES = APP_PAGES.map((p) => p.value);

export const appPageLabel = (value) => APP_PAGES.find((p) => p.value === value)?.label ?? "";

const byValue = new Map(NOTIFICATION_CATEGORIES.map((c) => [c.value, c]));

export const categoryOfKind = (kind) =>
  NOTIFICATION_CATEGORIES.find((c) => c.kinds.includes(kind))?.value ?? "general";

export const categoryLabel = (value) => byValue.get(value)?.label ?? value;

export const defaultPage = (value) => byValue.get(value)?.page ?? "notifications";

export const pushDefault = (value) => byValue.get(value)?.pushDefault !== false;

export const pushAllowed = (value, choice) =>
  typeof choice === "boolean" ? choice : pushDefault(value);
