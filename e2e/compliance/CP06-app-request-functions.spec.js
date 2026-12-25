import { test, expect } from "@playwright/test";
import { buildPatient } from "../helpers/builders.mjs";
import { getPool } from "../helpers/db.mjs";

const CALLS = [
  [
    "refill request",
    `SELECT app_create_refill_request($1, '[{"medication_name":"E2E","quantity":1}]'::jsonb)`,
  ],
  ["dose change", `SELECT app_create_dose_change_request($1, 'm1', 'E2E', '500', '250')`],
  ["dose change cancel", `SELECT app_cancel_dose_change_request(gen_random_uuid(), $1)`],
  [
    "side effect",
    `SELECT app_upsert_patient_side_effect(NULL, $1, 'm1', 'E2E medicine', 'E2E nausea')`,
  ],
  ["side effect delete", `SELECT app_delete_patient_side_effect(gen_random_uuid(), $1)`],
];

const HIDDEN = [
  "gini_create_refill_request(integer,jsonb,text)",
  "gini_create_dose_change_request(integer,text,text,text,text,text,text)",
  "gini_cancel_dose_change_request(uuid,integer)",
  "gini_upsert_patient_side_effect(uuid,integer,text,text,text,text,text,text,text,text)",
  "gini_delete_patient_side_effect(uuid,integer)",
];

async function callAs(ownIds, sql, patientId) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ role: "authenticated", app_patient_ids: ownIds }),
    ]);
    await client.query("SET LOCAL ROLE authenticated");
    await client.query(sql, [patientId]);
    return "allowed";
  } catch (error) {
    return error.code;
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

test("an app patient can only send requests for their own record", async () => {
  const me = await buildPatient();
  const other = await buildPatient();
  for (const [name, sql] of CALLS) {
    expect(await callAs([me.id], sql, me.id), `${name}: own record`).toBe("allowed");
    expect(await callAs([me.id], sql, other.id), `${name}: someone else`).toBe("42501");
    expect(await callAs([], sql, me.id), `${name}: staff token`).toBe("42501");
  }
});

test("the unchecked originals stay closed to app users", async () => {
  for (const signature of HIDDEN) {
    const { rows } = await getPool().query(
      `SELECT has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') AS signed_in,
              has_function_privilege('anon', $1::regprocedure, 'EXECUTE') AS anon`,
      [signature],
    );
    expect(rows[0], signature).toEqual({ signed_in: false, anon: false });
  }
});
