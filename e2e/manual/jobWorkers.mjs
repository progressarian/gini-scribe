import { assertTestDatabase } from "../setup/guard.mjs";

assertTestDatabase(process.env.DATABASE_URL);
const { startJobWorkers, stopJobWorkers } = await import("../../server/services/jobs/workers.js");

startJobWorkers();
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await stopJobWorkers();
    process.exit(0);
  });
}
