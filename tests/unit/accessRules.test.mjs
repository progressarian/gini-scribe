import assert from "node:assert/strict";
import test from "node:test";
import { accessTarget } from "../../server/services/compliance/accessRules.js";
import { ACCESS_SECTIONS } from "../../shared/patientAccess.js";

const ID = "0b9f7c1e-1111-4222-8333-444455556666";
const CASES = [
  ["/api/patients/12", "patient", "chart"],
  ["/api/patients/12/labs", "patient", "labs"],
  ["/api/patients/12/medications", "patient", "medicines"],
  ["/api/patients/12/collection/history", "patient", "medicines"],
  ["/api/visit/12", "patient", "visit"],
  ["/api/visit/12/lab-count", "patient", "visit"],
  ["/api/documents/7/stream", "document", "documents"],
  ["/api/consultations/7", "consultation", "consultation"],
  [`/api/billing/bills/${ID}`, "bill", "billing"],
  ["/api/billing/patients/12/deposit", "patient", "billing"],
  [`/api/giniflow/stations/doctor/${ID}/advice`, "giniflow_visit", "station"],
  [`/api/giniflow/lab/${ID}/results`, "lab_order", "labs"],
];

test("patient record reads are recognised", () => {
  for (const [path, kind, section] of CASES) {
    const target = accessTarget(path);
    assert.deepEqual([target?.kind, target?.section], [kind, section], path);
    assert.ok(ACCESS_SECTIONS.some((s) => s.value === section));
  }
});

test("lists, searches and non-patient paths are ignored", () => {
  for (const path of [
    "/api/patients",
    "/api/patients/check-duplicate",
    "/api/doctors/12",
    "/api/giniflow/stations/doctor/queue",
    "/api/patients/99999999999",
  ])
    assert.equal(accessTarget(path), null, path);
});
