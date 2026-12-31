// Centralized query key factory. Every key starts with a stable namespace
// ("opd", "visit", "companion") so mutations can invalidate a whole family
// with a single prefix match: queryClient.invalidateQueries({ queryKey: qk.opd.all }).
//
// Rule: always go through this factory. Ad-hoc string keys at call sites
// lead to typos that silently skip cache invalidation.

export const qk = {
  slotCatalog: ["slot-catalog"],
  clinicHolidays: ["clinic-holidays"],
  slotBookings: (doctorId, date, start) => ["slot-bookings", doctorId, date, start],
  openSundays: {
    all: ["open-sundays"],
    doctor: (doctorId) => ["open-sundays", doctorId],
  },
  dateRequests: {
    all: ["date-requests"],
    list: (params) => ["date-requests", "list", params],
  },
  serviceRequests: {
    all: ["service-requests"],
    list: (params) => ["service-requests", "list", params],
  },
  labAppRequests: {
    all: ["lab-app-requests"],
    list: (params) => ["lab-app-requests", "list", params],
  },
  bookingApprovals: {
    latest: (ids) => ["booking-approvals", "latest", ids.join(",")],
    mine: ["booking-approvals", "mine"],
  },
  opd: {
    all: ["opd"],
    appointments: (date) => ["opd", "appointments", date],
    appointmentsRange: (start, end) => ["opd", "appointments-range", start, end],
  },
  visit: {
    all: ["visit"],
    byPatient: (patientId, appointmentId) => [
      "visit",
      String(patientId),
      appointmentId ? String(appointmentId) : null,
    ],
    labCount: (patientId) => ["visit", String(patientId), "lab-count"],
    notes: (patientId) => ["visit", String(patientId), "notes"],
    prescriptions: (patientId) => ["visit", String(patientId), "prescription"],
    prescription: (patientId, appointmentId) => [
      "visit",
      String(patientId),
      "prescription",
      appointmentId ? String(appointmentId) : null,
    ],
    medicineCards: (patientId) => ["visit", String(patientId), "medicine-card"],
    medicineCard: (patientId, appointmentId) => [
      "visit",
      String(patientId),
      "medicine-card",
      appointmentId ? String(appointmentId) : null,
    ],
    workup: (patientId, appointmentId, visitId) => [
      "visit",
      String(patientId),
      "workup",
      appointmentId ? String(appointmentId) : null,
      visitId ? String(visitId) : null,
    ],
  },
  companion: {
    all: ["companion"],
    patient: (id) => ["companion", "patient", String(id)],
    patients: (params) => ["companion", "patients", params],
    appointments: (date) => ["companion", "appointments", date],
  },
  patient: {
    all: ["patient"],
    full: (id) => ["patient", "full", String(id)],
  },
  pastedVisits: {
    context: (patientId, visitDate, ...doctorId) => [
      "pasted-visits",
      "context",
      String(patientId),
      visitDate,
      ...doctorId,
    ],
  },
  patientHistory: {
    search: (term) => ["patient-history", "search", term],
    summary: (patientId) => ["patient-history", String(patientId), "summary"],
    section: (patientId, section) => ["patient-history", String(patientId), section],
  },
  patientBlocks: {
    all: ["patient-blocks"],
    status: (patientIds) => ["patient-blocks", "status", patientIds],
    list: (params) => ["patient-blocks", "list", params || null],
    history: (patientId) => ["patient-blocks", "history", String(patientId)],
  },
  privacy: {
    all: ["privacy"],
    requests: (params) => ["privacy", "requests", params],
    request: (id) => ["privacy", "request", id],
    accessLog: (params) => ["privacy", "access-log", params],
    patients: (q) => ["privacy", "patients", q],
  },
  patientConsents: {
    one: (patientId) => ["patient-consents", String(patientId)],
  },
  patientAppUnlinks: {
    all: ["patient-app-unlinks"],
    family: (patientId) => ["patient-app-unlinks", "family", String(patientId)],
  },
  flow: {
    all: ["flow"],
    visits: (date, status) => ["flow", "visits", date, status || null],
    visit: (id) => ["flow", "visit", String(id)],
    activeVisit: (patientDbId, fileNo) => [
      "flow",
      "active-visit",
      patientDbId || null,
      fileNo || null,
    ],
    queue: (role, date) => ["flow", "queue", role, date],
    visitTypes: () => ["flow", "visit-types"],
    stepCatalog: () => ["flow", "step-catalog"],
    template: (visitType) => ["flow", "template", visitType],
    staff: (role) => ["flow", "staff", role || null],
    appointments: (date, q, doctor) => ["flow", "appointments", date, q || null, doctor || null],
  },
  home: {
    all: ["home"],
    stats: (date) => ["home", "stats", date],
  },
  ghm: {
    all: ["ghm"],
    doctors: () => ["ghm", "doctors"],
    ccAgents: () => ["ghm", "cc-agents"],
    list: (params) => ["ghm", "list", params],
    statusChanges: (params) => ["ghm", "status-changes", params],
    biomarkers: (patientIds) => ["ghm", "biomarkers", patientIds],
    lastVisit: (patientIds) => ["ghm", "last-visit", patientIds],
    obtTeam: () => ["ghm", "obt-team"],
    obtAssignments: (patientIds) => ["ghm", "obt-assignments", patientIds],
    slotCounts: (dates) => ["ghm", "slot-counts", dates],
    categoryCounts: (date) => ["ghm", "category-counts", date || null],
    attemptCounts: (appointmentIds) => ["ghm", "attempt-counts", appointmentIds],
    activeCalls: (appointmentIds) => ["ghm", "active-calls", appointmentIds],
    callAttempts: (appointmentId) => ["ghm", "call-attempts", String(appointmentId)],
    callSessions: (appointmentId) => ["ghm", "call-sessions", String(appointmentId)],
    unloggedCalls: () => ["ghm", "unlogged-calls"],
    changes: (appointmentId) => ["ghm", "changes", String(appointmentId)],
    availability: (doctor, date) => ["ghm", "availability", doctor || null, date || null],
    conflicts: (date) => ["ghm", "conflicts", date],
    patientByFileNo: (fileNo) => ["ghm", "patient-by-file-no", fileNo || null],
    patientByPhone: (phone) => ["ghm", "patient-by-phone", phone || null],
    // Invalidation prefixes: one name covers every page / id batch / date under
    // it. A mutation names only the queries its write actually changed —
    // invalidating `all` refetched a dozen queries, the expensive day list
    // among them, and froze the sheet on every edit.
    any: {
      list: ["ghm", "list"],
      slotCounts: ["ghm", "slot-counts"],
      obtAssignments: ["ghm", "obt-assignments"],
      categoryCounts: ["ghm", "category-counts"],
      attemptCounts: ["ghm", "attempt-counts"],
      activeCalls: ["ghm", "active-calls"],
      callAttempts: ["ghm", "call-attempts"],
      callSessions: ["ghm", "call-sessions"],
      unloggedCalls: ["ghm", "unlogged-calls"],
      changes: ["ghm", "changes"],
      availability: ["ghm", "availability"],
      conflicts: ["ghm", "conflicts"],
    },
  },
  analytics: {
    all: ["analytics"],
    meta: () => ["analytics", "meta"],
    section: (id, cohort = null) => ["analytics", "section", String(id), cohort || "all"],
  },
  messages: {
    all: ["messages"],
    thread: (patientId, role = null, doctor = null) => [
      "messages",
      "thread",
      String(patientId),
      role || null,
      doctor || null,
    ],
    // Conversation-centric keys (2026-04-23 rebuild)
    conversations: (kind) => ["conversations", String(kind || "doctor")],
    conversation: (conversationId) => ["conversation", String(conversationId)],
    conversationMessages: (conversationId) => ["conversation", String(conversationId), "messages"],
  },
};
