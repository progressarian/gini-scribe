import crypto from "node:crypto";
import { request } from "@playwright/test";
import jwt from "jsonwebtoken";
import { API_URL, e2eValues } from "../setup/testEnv.mjs";
import { query } from "./db.mjs";

export async function patientApi(patient) {
  const jti = crypto.randomUUID();
  const { id, name, phone } = patient;
  const token = jwt.sign(
    { kind: "patient", db: "hospital", patient_id: id, name, phone, jti },
    e2eValues().JWT_SECRET,
    { expiresIn: "10m" },
  );
  await query(
    `INSERT INTO auth_sessions (kind, patient_db, patient_ref, token, expires_at)
     VALUES ('patient', 'hospital', $1, $2, NOW() + INTERVAL '10 minutes')`,
    [String(id), jti],
  );
  return request.newContext({ baseURL: API_URL, extraHTTPHeaders: { "x-auth-token": token } });
}
