// Ask Gini's booking tools against the local e2e database, in one transaction
// that is always rolled back. No model call. From server/:
//   npm run smoke:agent-booking
import assert from "node:assert/strict";
import { TEST_DATABASE_URL } from "../../e2e/setup/guard.mjs";

process.env.DATABASE_URL = TEST_DATABASE_URL;
const { default: pool } = await import("../config/db.js");
const { runAgentTool } = await import("../services/agent/toolbox.js");
const { createServiceRequest } = await import("../services/patientApp/serviceRequests.js");
const { appendTurn, getOrCreateConversation, lastReplyText } =
  await import("../services/agent/conversations.js");
const { indiaToday } = await import("../services/billing/categoryResolver.js");

const nextOpenDay = () => {
  const d = new Date(`${indiaToday()}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (d.getUTCDay() === 0);
  return d.toISOString().slice(0, 10);
};

const db = await pool.connect();
try {
  await db.query("BEGIN");
  const { rows } = await db.query("SELECT id FROM patients ORDER BY id LIMIT 2");
  const [mine, other] = rows.map((r) => r.id);
  const go = (name, input = {}, id = mine) =>
    runAgentTool(name, input, { pool: db, scribePatientId: id }, []);

  const group = await db.query(
    `INSERT INTO app_service_options (service_id, name, plan, is_active)
     VALUES ('mri', 'Smoke knee', 'group', TRUE) RETURNING id`,
  );
  await db.query(
    `INSERT INTO app_service_options (service_id, parent_id, name, plan, price, is_active)
     VALUES ('mri', $1, 'Plain', 'single', 4500, TRUE), ('mri', $1, 'Contrast', 'single', NULL, TRUE)`,
    [group.rows[0].id],
  );

  const { result: offered } = await go("get_booking_options");
  const service = offered.services.find((s) => s.service_id === "mri");
  assert.deepEqual(service.options.map((o) => [o.name, o.price]).sort(), [
    ["Smoke knee · Contrast", null],
    ["Smoke knee · Plain", 4500],
  ]);
  const option = service.options[0];
  const date = nextOpenDay();

  const cards = (await go("show_booking_options", { service_ids: [service.service_id] })).action;
  assert.equal(cards.items[0].option_id, option.option_id);
  assert.equal(cards.items[0].price, option.price);
  const scans = (await go("show_booking_options", { category: "test" })).action.items;
  assert.equal(scans.find((i) => i.service_id === "mri").price, 4500);

  const wanted = { service_id: service.service_id, option_id: option.option_id, date };
  assert.equal((await go("open_booking", wanted)).action.date, date);
  assert.ok((await go("open_booking", { ...wanted, option_id: 999999 })).result.error);

  const saved = await createServiceRequest(mine, { serviceId: "diabetes", date }, db);
  assert.match(
    (await go("open_booking", { service_id: "diabetes" })).result.error,
    /already asked/,
  );
  assert.ok((await go("open_booking", { service_id: "diabetes" }, other)).action);
  assert.equal((await go("get_my_bookings")).result.bookings[0].request_id, saved.id);
  assert.equal((await go("get_my_bookings", {}, other)).result.bookings.length, 0);
  const page = { page: "booking_request", request_id: saved.id };
  assert.equal((await go("open_app_page", page)).action.request_id, saved.id);
  assert.ok((await go("open_app_page", page, other)).result.error);

  const doc = await db.query(
    `INSERT INTO documents (patient_id, doc_type, title, doc_date)
     VALUES ($1, 'prescription', 'Test', CURRENT_DATE) RETURNING id`,
    [mine],
  );
  const file = { document_id: doc.rows[0].id };
  assert.equal((await go("open_document", file)).action.document_id, file.document_id);
  assert.ok((await go("open_document", file, other)).result.error);

  assert.ok(Array.isArray((await go("get_lab_status")).result.orders));
  assert.ok("appointment" in (await go("get_next_visit")).result);

  const thread = await getOrCreateConversation(db, mine, null);
  await appendTurn(db, thread, { role: "user", content: "hi" }, [
    { role: "assistant", content: [{ type: "text", text: "Open it?" }] },
  ]);
  const again = await getOrCreateConversation(db, mine, null);
  assert.equal(again.id, thread.id);
  assert.equal(lastReplyText(again), "Open it?");
  assert.notEqual((await getOrCreateConversation(db, other, null)).id, thread.id);
  await db.query(
    "UPDATE agent_conversations SET last_message_at = NOW() - INTERVAL '25 hours' WHERE id = $1",
    [thread.id],
  );
  assert.notEqual((await getOrCreateConversation(db, mine, null)).id, thread.id);
  console.log("Ask Gini booking tools: all checks passed");
} finally {
  await db.query("ROLLBACK");
  db.release();
  await pool.end();
}
