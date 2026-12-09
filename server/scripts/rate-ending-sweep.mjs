import "../loadEnv.js";
import pool from "../config/db.js";
import { runRateEndingSweep } from "../services/billing/rateEndingAlerts.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const flag = process.argv.indexOf("--today");
const today = flag === -1 ? undefined : process.argv[flag + 1];

const isLocal = () => {
  try {
    return ["localhost", "127.0.0.1"].includes(new URL(process.env.DATABASE_URL).hostname);
  } catch {
    return false;
  }
};

if (today !== undefined && !DATE.test(today)) {
  console.error("Usage: node server/scripts/rate-ending-sweep.mjs [--today YYYY-MM-DD]");
  process.exit(1);
}
if (today !== undefined && !isLocal()) {
  console.error(
    "Refusing to pretend a date against a non-local database: that would send real admins a false reminder. Point DATABASE_URL at a local database to use --today.",
  );
  process.exit(1);
}

try {
  const result = await runRateEndingSweep(pool, today);
  console.log(JSON.stringify(result, null, 2));
} finally {
  await pool.end();
}
