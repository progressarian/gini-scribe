import { accessTarget, listTarget } from "../services/compliance/accessRules.js";
import { recordAccess } from "../services/compliance/accessLog.js";

const wasServed = (status) => (status >= 200 && status < 300) || status === 304;

export function recordPatientAccess(req, res, next) {
  if (req.method !== "GET" || !req.doctor?.doctor_id) return next();
  const target = accessTarget(req.path) || listTarget(req.path, req.query);
  if (!target) return next();
  const { doctor_id, role } = req.doctor;
  const { ip } = req;
  res.on("finish", () => {
    if (wasServed(res.statusCode)) recordAccess({ ...target, doctor_id, role, ip });
  });
  next();
}
