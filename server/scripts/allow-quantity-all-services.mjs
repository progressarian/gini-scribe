import "../loadEnv.js";
import pool from "../config/db.js";
import { writeAuditMany } from "../services/billing/audit.js";

const argv = process.argv.slice(2);
const flag = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const APPLY = argv.includes("--apply");
const BATCH = Number(flag("batch") ?? 100);
const ACTOR = flag("actor") ? Number(flag("actor")) : null;
const PAUSE_MS = 250;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const NEXT = `
  SELECT id FROM service_items
   WHERE NOT allow_quantity AND id > $1
   ORDER BY id
   LIMIT $2`;

const UPDATE = `
  UPDATE service_items
     SET allow_quantity = TRUE, updated_at = NOW(), updated_by = COALESCE($2, updated_by)
   WHERE id = ANY($1::int[]) AND NOT allow_quantity
  RETURNING id, code, name`;

async function writeBatch(client, ids) {
  const { rows } = await client.query(UPDATE, [ids, ACTOR]);
  await writeAuditMany(
    client,
    rows.map((item) => ({
      entity: "service_items",
      entityId: item.id,
      action: "update",
      before: { code: item.code, name: item.name, allow_quantity: false },
      after: { code: item.code, name: item.name, allow_quantity: true },
    })),
    { actorId: ACTOR },
  );
  return rows.length;
}

async function main() {
  const { rows: counts } = await pool.query(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT allow_quantity)::int AS todo
       FROM service_items`,
  );
  console.log(
    `Services ${counts[0].total} · already on ${counts[0].total - counts[0].todo} · to turn on ${counts[0].todo}`,
  );
  console.log(`Mode: ${APPLY ? "APPLY" : "DRY RUN (rolled back)"}`);

  let after = 0;
  let written = 0;
  for (;;) {
    const { rows } = await pool.query(NEXT, [after, BATCH]);
    if (!rows.length) break;
    const ids = rows.map((row) => row.id);
    after = ids[ids.length - 1];
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      written += await writeBatch(client, ids);
      await client.query(APPLY ? "COMMIT" : "ROLLBACK");
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      throw e;
    } finally {
      client.release();
    }
    console.log(`  ${APPLY ? "turned on" : "would turn on"} ${written} of ${counts[0].todo}`);
    await sleep(PAUSE_MS);
  }
  console.log(
    APPLY ? `Done: ${written} services turned on.` : "Dry run only. Add --apply to write.",
  );
}

main()
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
