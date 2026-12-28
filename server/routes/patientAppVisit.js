// Patient app: next appointment, pre-visit lab booking, lab status and report
// links. Every /patient/app/* route here is scoped by authorizeAppPatient (own
// record + linked family). /public/report/* is the unauthenticated page behind
// the WhatsApp link — the opaque token is the only credential.
import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { validate } from "../middleware/validate.js";
import { authorizeAppPatient } from "../services/patientApp/access.js";
import {
  nextVisitFor,
  placeLabOrder,
  savedAddress,
  quoteTests,
  snoozeNudge,
} from "../services/patientApp/nextVisit.js";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationsRead,
} from "../services/patientApp/notifications.js";
import { patientPrefs, setPatientPref } from "../services/patientApp/notificationRules.js";
import { signalChannel } from "../services/patientApp/notificationSignal.js";
import { NOTIFICATION_CATEGORY_VALUES } from "../../shared/patientNotifications.js";
import { settleOfferNotice } from "../services/patientApp/offerNotice.js";
import { homeCollectionFullDays } from "../services/giniflow/homeCollectionLoad.js";
import { packagesForCategory } from "../services/patientApp/labPackages.js";
import { patientCategory, searchLabCatalog } from "../services/patientApp/labPricing.js";
import { labStatusFor } from "../services/patientApp/labStatus.js";
import { trackForPatientToday } from "../services/giniflow/journey.js";
import { visitFlowForPatientToday } from "../services/patientApp/visitFlow.js";
import {
  cancelDateRequest,
  createDateRequest,
  latestForPatient,
} from "../services/patientApp/dateRequests.js";
import { confirmVisit } from "../services/patientApp/visitConfirmations.js";
import {
  cancelServiceRequest,
  changeServiceDate,
  createServiceRequest,
  listForPatient as serviceRequestsFor,
} from "../services/patientApp/serviceRequests.js";
import { bookOnGhm } from "../services/patientApp/bookOnGhm.js";
import { acceptOffer } from "../services/patientApp/serviceOffers.js";
import { bookSelf, daysFor, selfBookingFor, slotsFor } from "../services/patientApp/selfBooking.js";
import { catalogFor as serviceCatalogFor } from "../services/patientApp/serviceOptions.js";
import { issuedPrescription, prescriptionFile } from "../services/patientApp/prescription.js";
import { publicReport } from "../services/patientApp/publicReport.js";
import {
  createShareLink,
  reportMessageFor,
  reportReadyText,
  resolveShareLink,
} from "../services/patientApp/reportLinks.js";
import { requireDoctor } from "../middleware/auth.js";
import pool from "../config/db.js";
import { resolveDocumentUrl } from "./documents.js";
import {
  appDateRequestSchema,
  appServiceDateSchema,
  appServiceRequestSchema,
  appSelfBookingSchema,
  notificationPrefSchema,
  notificationsReadSchema,
  appLabNudgeSchema,
  appVisitConfirmSchema,
  appLabOrderSchema,
  appLabQuoteSchema,
} from "../schemas/index.js";

const router = Router();

const sendError = (res, e, label) =>
  e?.status && e.status < 500
    ? res.status(e.status).json({
        error: e.message,
        ...(e.code ? { code: e.code } : {}),
        ...(e.details ? { details: e.details } : {}),
      })
    : handleError(res, e, label);

router.get("/patient/app/next-visit/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const [next, fullDays, address] = await Promise.all([
      nextVisitFor(id),
      homeCollectionFullDays().catch(() => []),
      savedAddress(id).catch(() => null),
    ]);
    res.json({ ...next, home_collection_full_days: fullDays, saved_address: address });
  } catch (e) {
    sendError(res, e, "Patient next visit");
  }
});

// Today's Gini Flow journey (the stops the desk sets on /giniflow/manager), so
// the patient sees where they are and what comes next without asking anyone.
// `journey: null` when they have no Gini Flow visit today.
router.get("/patient/app/visit-journey/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const [journey, flow] = await Promise.all([
      trackForPatientToday(id),
      visitFlowForPatientToday(id),
    ]);
    res.json({ journey: journey && { ...journey, flow } });
  } catch (e) {
    sendError(res, e, "Patient visit journey");
  }
});

// HEAD answers "is there one?" without rendering; Express would otherwise run
// the GET handler, and the render, twice for every open.
router.head("/patient/app/prescription/:patientId/:day", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    await issuedPrescription(id, req.params.day);
    res.set("Content-Type", "application/pdf").end();
  } catch (e) {
    sendError(res, e, "Patient prescription check");
  }
});

router.get("/patient/app/prescription/:patientId/:day", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const file = await prescriptionFile(id, req.params.day);
    res.set("Content-Type", file.contentType);
    res.set("Content-Disposition", `inline; filename="Prescription-${req.params.day}.pdf"`);
    res.set("Cache-Control", "private, no-store");
    res.send(file.bytes);
  } catch (e) {
    sendError(res, e, "Patient prescription");
  }
});

// "Change date" from the app. Staff decide on /desk-requests or the lab's
// requests page; the app reads the newest answer for each kind back here.
router.post("/patient/app/date-requests", validate(appDateRequestSchema), async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.body.patientId);
    if (!id) return;
    res.status(201).json(await createDateRequest(id, { kind: req.body.kind, date: req.body.date }));
  } catch (e) {
    sendError(res, e, "Patient date change request");
  }
});

router.post(
  "/patient/app/visit-confirmations",
  validate(appVisitConfirmSchema),
  async (req, res) => {
    try {
      const id = await authorizeAppPatient(req, res, req.body.patientId);
      if (!id) return;
      res.status(201).json(await confirmVisit(id));
    } catch (e) {
      sendError(res, e, "Patient visit confirmation");
    }
  },
);

router.get("/patient/app/date-requests/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    res.json(await latestForPatient(id));
  } catch (e) {
    sendError(res, e, "Patient date change requests");
  }
});

// "Request booking" for a doctor, scan or therapy. Staff accept it on
// /desk-requests, which books it on /ghm; the app lists every request here.
router.post(
  "/patient/app/service-requests",
  validate(appServiceRequestSchema),
  async (req, res) => {
    try {
      const id = await authorizeAppPatient(req, res, req.body.patientId);
      if (!id) return;
      res.status(201).json(
        await createServiceRequest(id, {
          serviceId: req.body.serviceId,
          date: req.body.date,
          optionId: req.body.optionId ?? null,
          endDate: req.body.endDate ?? null,
        }),
      );
    } catch (e) {
      sendError(res, e, "Patient service request");
    }
  },
);

// What the patient can pick inside each service (which X-ray, physio package,
// kind of home care), priced for this patient's category.
router.get("/patient/app/service-catalog/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    res.json({ services: await serviceCatalogFor(id) });
  } catch (e) {
    sendError(res, e, "Patient service catalogue");
  }
});

router.get("/patient/app/notifications/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const { category, before } = req.query;
    const list = await listNotifications(id, {
      category: NOTIFICATION_CATEGORY_VALUES.includes(category) ? category : null,
      before: /^\d{1,18}$/.test(before ?? "") ? before : null,
    });
    res.json({ ...list, channel: signalChannel(id) });
  } catch (e) {
    sendError(res, e, "Patient notifications");
  }
});

router.post(
  "/patient/app/notifications/:patientId/read",
  validate(notificationsReadSchema),
  async (req, res) => {
    try {
      const id = await authorizeAppPatient(req, res, req.params.patientId);
      if (!id) return;
      res.json(
        await (req.body.all
          ? markAllNotificationsRead(id)
          : markNotificationsRead(id, req.body.ids)),
      );
    } catch (e) {
      sendError(res, e, "Mark patient notifications read");
    }
  },
);

router.get("/patient/app/notification-prefs/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    res.json(await patientPrefs(id));
  } catch (e) {
    sendError(res, e, "Patient notification settings");
  }
});

router.put(
  "/patient/app/notification-prefs/:patientId",
  validate(notificationPrefSchema),
  async (req, res) => {
    try {
      const id = await authorizeAppPatient(req, res, req.params.patientId);
      if (!id) return;
      res.json(await setPatientPref(id, req.body.category, req.body.push_enabled));
    } catch (e) {
      sendError(res, e, "Save patient notification settings");
    }
  },
);

router.get("/patient/app/service-requests/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    res.json(await serviceRequestsFor(id));
  } catch (e) {
    sendError(res, e, "Patient service requests");
  }
});

const requestIdOf = (req, res) => {
  const requestId = Number.parseInt(req.params.id, 10);
  if (Number.isInteger(requestId) && requestId > 0) return requestId;
  res.status(400).json({ error: "Invalid request" });
  return null;
};

router.post(
  "/patient/app/service-requests/:patientId/:id/date",
  validate(appServiceDateSchema),
  async (req, res) => {
    try {
      const id = await authorizeAppPatient(req, res, req.params.patientId);
      if (!id) return;
      const requestId = requestIdOf(req, res);
      if (!requestId) return;
      const saved = await changeServiceDate(id, requestId, req.body.date);
      await settleOfferNotice(requestId);
      res.json(saved);
    } catch (e) {
      sendError(res, e, "Change service request date");
    }
  },
);

router.post(
  "/patient/app/service-requests/:patientId/:id/offer/:offerId/accept",
  async (req, res) => {
    try {
      const id = await authorizeAppPatient(req, res, req.params.patientId);
      if (!id) return;
      const requestId = requestIdOf(req, res);
      if (!requestId) return;
      const offerId = Number.parseInt(req.params.offerId, 10);
      if (!(offerId > 0)) return res.status(400).json({ error: "Invalid offer" });
      const saved = await acceptOffer(id, requestId, offerId, (request, offer, staff) =>
        bookOnGhm({ ...req, doctor: staff }, request, { ...offer, date: offer.offer_day }),
      );
      await settleOfferNotice(requestId);
      res.json(saved);
    } catch (e) {
      sendError(res, e, "Accept an offered slot");
    }
  },
);

// Self-booking for patients who missed a visit (services/patientApp/selfBooking.js).
// Every rule is enforced there, on the server: the app's own filtering is only
// for showing the right choices.
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

router.get("/patient/app/self-booking/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    res.json(await selfBookingFor(id));
  } catch (e) {
    sendError(res, e, "App self-booking");
  }
});

router.get("/patient/app/self-booking/:patientId/days", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const doctorId = Number.parseInt(req.query.doctor_id, 10);
    if (!(doctorId > 0)) return res.status(400).json({ error: "Choose a doctor." });
    res.json(await daysFor(id, doctorId));
  } catch (e) {
    sendError(res, e, "App self-booking days");
  }
});

router.get("/patient/app/self-booking/:patientId/slots", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const doctorId = Number.parseInt(req.query.doctor_id, 10);
    const date = String(req.query.date || "");
    if (!(doctorId > 0)) return res.status(400).json({ error: "Choose a doctor." });
    if (!ISO_DAY.test(date)) return res.status(400).json({ error: "Choose a date." });
    res.json(await slotsFor(id, doctorId, date));
  } catch (e) {
    sendError(res, e, "App self-booking slots");
  }
});

router.post(
  "/patient/app/self-booking/:patientId",
  validate(appSelfBookingSchema),
  async (req, res) => {
    try {
      const id = await authorizeAppPatient(req, res, req.params.patientId);
      if (!id) return;
      res.status(201).json(await bookSelf(req, id, req.body));
    } catch (e) {
      sendError(res, e, "App self-booking create");
    }
  },
);

router.post("/patient/app/service-requests/:patientId/:id/cancel", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const requestId = requestIdOf(req, res);
    if (!requestId) return;
    const saved = await cancelServiceRequest(id, requestId);
    await settleOfferNotice(requestId);
    res.json(saved);
  } catch (e) {
    sendError(res, e, "Withdraw service request");
  }
});

router.post("/patient/app/date-requests/:patientId/:id/cancel", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const requestId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(requestId)) return res.status(400).json({ error: "Invalid request" });
    res.json(await cancelDateRequest(id, requestId));
  } catch (e) {
    sendError(res, e, "Cancel date change request");
  }
});

router.get("/patient/app/lab-catalog/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    const q = typeof req.query.q === "string" ? req.query.q.slice(0, 80) : "";
    const category = await patientCategory(id);
    res.json({ items: await searchLabCatalog(q, category) });
  } catch (e) {
    sendError(res, e, "Patient lab catalogue");
  }
});

router.get("/patient/app/lab-packages/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    res.json({ items: await packagesForCategory(await patientCategory(id)) });
  } catch (e) {
    sendError(res, e, "Patient lab packages");
  }
});

router.post("/patient/app/lab-quote", validate(appLabQuoteSchema), async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.body.patientId);
    if (!id) return;
    const next = req.body.appointmentId ? await nextVisitFor(id) : null;
    const visitDate =
      next?.appointment?.id === req.body.appointmentId ? (next?.appointment?.date ?? null) : null;
    res.json(
      await quoteTests({
        patientId: id,
        appointmentId: visitDate ? req.body.appointmentId : null,
        tests: req.body.tests,
        packageIds: req.body.packageIds,
        visitDate,
        offerId: req.body.offerId ?? null,
      }),
    );
  } catch (e) {
    sendError(res, e, "Patient lab quote");
  }
});

router.post("/patient/app/lab-orders", validate(appLabOrderSchema), async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.body.patientId);
    if (!id) return;
    res.status(201).json(await placeLabOrder(id, req.body));
  } catch (e) {
    sendError(res, e, "Patient lab order");
  }
});

router.post("/patient/app/lab-nudge/snooze", validate(appLabNudgeSchema), async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.body.patientId);
    if (!id) return;
    res.json(await snoozeNudge(id, req.body.appointmentId));
  } catch (e) {
    sendError(res, e, "Patient lab nudge");
  }
});

router.get("/patient/app/lab-status/:patientId", async (req, res) => {
  try {
    const id = await authorizeAppPatient(req, res, req.params.patientId);
    if (!id) return;
    res.json(await labStatusFor(id));
  } catch (e) {
    sendError(res, e, "Patient lab status");
  }
});

// The app opened a /r/<token> link: tell it which report (and whose) to show,
// but only if the logged-in session may see that patient.
router.get("/patient/app/report-link/:token", async (req, res) => {
  try {
    const link = await resolveShareLink(req.params.token);
    if (!link) return res.status(404).json({ error: "This link has expired" });
    const id = await authorizeAppPatient(req, res, link.patientId);
    if (!id) return;
    res.json({ patientId: id, documentId: link.document.id, title: link.document.title });
  } catch (e) {
    sendError(res, e, "Patient report link");
  }
});

router.get("/public/report/:token", async (req, res) => {
  try {
    const report = await publicReport(req.params.token);
    if (!report) return res.status(404).json({ error: "This link has expired or is invalid" });
    res.set("Cache-Control", "no-store");
    res.set("X-Robots-Tag", "noindex");
    res.json(report);
  } catch (e) {
    handleError(res, e, "Public report");
  }
});

router.get("/public/report/:token/file", async (req, res) => {
  try {
    const link = await resolveShareLink(req.params.token);
    if (!link) return res.status(404).json({ error: "This link has expired or is invalid" });
    const file = await resolveDocumentUrl(link.document.id);
    if (file.error) return res.status(file.status || 404).json({ error: file.error });
    res.set("Cache-Control", "no-store");
    if (file.buffer) {
      res.set("Content-Type", file.mimeType || "application/pdf");
      res.set("Content-Disposition", "inline");
      return res.send(file.buffer);
    }
    res.redirect(302, file.url);
  } catch (e) {
    handleError(res, e, "Public report file");
  }
});

// Staff: a share link for one report, plus a ready-to-send WhatsApp text. The
// team sends it themselves (wa.me) — there is no automated WhatsApp here.
// /api/documents is gated by PATIENT_CHART in ROUTE_CAPABILITIES.
router.post("/documents/:id/share-link", requireDoctor, async (req, res) => {
  try {
    const documentId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(documentId)) return res.status(400).json({ error: "Invalid document" });
    const { url, document } = await createShareLink({
      documentId,
      createdBy: req.doctor?.doctor_id ?? null,
    });
    const { rows } = await pool.query(`SELECT name, phone FROM patients WHERE id = $1`, [
      document.patient_id,
    ]);
    const digits = String(rows[0]?.phone || "")
      .replace(/\D/g, "")
      .slice(-10);
    const text = `${reportReadyText(rows[0]?.name)} View it here: ${url}`;
    res.json({
      url,
      text,
      whatsapp_url:
        digits.length === 10 ? `https://wa.me/91${digits}?text=${encodeURIComponent(text)}` : null,
    });
  } catch (e) {
    sendError(res, e, "Report share link");
  }
});

router.get("/documents/:id/whatsapp-message", requireDoctor, async (req, res) => {
  try {
    const documentId = Number.parseInt(req.params.id, 10);
    if (!Number.isInteger(documentId)) return res.status(400).json({ error: "Invalid document" });
    res.json(await reportMessageFor(documentId));
  } catch (e) {
    sendError(res, e, "Report WhatsApp message");
  }
});

export default router;
