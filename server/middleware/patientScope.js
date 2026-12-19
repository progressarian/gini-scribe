import { authorizeAppPatient, mayActForAppPatient } from "../services/patientApp/access.js";
import { documentPatientId } from "../services/patientApp/documentOwner.js";
import { routePath } from "../utils/routePath.js";

const NUMBER = /^\d{1,9}$/;
const ID = "([^/]+)";

const rule = (methods, path, owner = null) => ({
  methods,
  pattern: new RegExp(`^/api/${path}$`),
  owner,
});

const inPath = (_req, [, id]) => id;
const inBody = (field) => (req) => req.body?.[field];
const ofDocument = (_req, [, id]) => documentPatientId(id);

const RULES = [
  rule(["GET", "POST", "PUT", "DELETE"], "patient/(?:app|auth)/.+"),
  rule(["GET"], "(?:health|doctors|auth/me)"),
  rule(["POST"], "(?:auth/(?:login|refresh|logout)|convert-heic|ai/complete)"),
  rule(["POST", "DELETE"], "push-tokens"),
  rule(["GET", "POST"], "flow/track/.+"),
  rule(["GET"], "(?:giniflow/track|public/report)/.+"),
  rule(["POST"], "lab-requests", inBody("patient_id")),
  rule(["POST"], "ai/agent", inBody("scribePatientId")),
  rule(["POST"], "ai/bulk-log", inBody("scribePatientId")),
  rule(["GET"], `patients/${ID}/(?:care-team|lab-requests)`, inPath),
  rule(["POST"], `patients/${ID}/documents`, inPath),
  rule(["POST"], `patients/${ID}/conversations/[^/]+/chat-attachment`, inPath),
  rule(["POST"], `patients/${ID}/chat-attachments/sign-url`, inPath),
  rule(["POST"], `patients/${ID}/appointments/[^/]+/pre-visit-symptoms`, inPath),
  rule(["POST"], `visit/${ID}/patient-summary/generate`, inPath),
  rule(["GET", "PATCH", "DELETE"], `documents/${ID}`, ofDocument),
  rule(["GET"], `documents/${ID}/(?:stream|file-url)`, ofDocument),
  rule(["POST"], `documents/${ID}/(?:upload-file|retry-extract)`, ofDocument),
];

const refuse = (res) => res.status(403).json({ error: "Not allowed" });

const ownsAttachedDocument = async (req) => {
  const attached = req.body?.document_id;
  if (attached === undefined || attached === null) return true;
  return mayActForAppPatient(req.patient, await documentPatientId(attached));
};

export async function patientScope(req, res, next) {
  const path = routePath(req);
  if (!req.patient || req.doctor || !path.startsWith("/api/")) return next();
  const method = req.method === "HEAD" ? "GET" : req.method;
  if (method === "OPTIONS") return next();

  const found = RULES.find((r) => r.methods.includes(method) && r.pattern.test(path));
  if (!found) return refuse(res);
  if (!found.owner) return next();

  try {
    const owner = String((await found.owner(req, found.pattern.exec(path))) ?? "").trim();
    if (NUMBER.test(owner)) {
      if (!(await authorizeAppPatient(req, res, owner))) return;
    } else if (!(await mayActForAppPatient(req.patient, owner))) {
      return refuse(res);
    }
    return (await ownsAttachedDocument(req)) ? next() : refuse(res);
  } catch (e) {
    return next(e);
  }
}
