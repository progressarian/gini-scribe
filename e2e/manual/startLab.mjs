import { spawn } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { API_URL, NETWORK_LOG, buildTestEnv, repoRoot } from "../setup/testEnv.mjs";
import { STORAGE_PORT } from "./labState.mjs";
import { startLocalStorage } from "./localStorage.mjs";

const blocker = pathToFileURL(path.join(repoRoot, "e2e", "setup", "blockNetwork.mjs")).href;
const env = buildTestEnv({
  SUPABASE_URL: `http://127.0.0.1:${STORAGE_PORT}`,
  SUPABASE_SERVICE_KEY: "local-manual-testing",
  E2E_NETWORK_LOG: NETWORK_LOG,
  NODE_OPTIONS: `--import=${blocker}`,
});

const storage = await startLocalStorage();
const children = [
  path.join(repoRoot, "server", "index.js"),
  path.join(repoRoot, "e2e", "manual", "jobWorkers.mjs"),
].map((script) =>
  spawn(process.execPath, [script], {
    cwd: path.join(repoRoot, "server"),
    env,
    stdio: "inherit",
  }),
);

console.log(`Lab test API ${API_URL}, local report files on port ${STORAGE_PORT}`);

let stopping = false;
const stop = (code = 0) => {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  storage.close();
  storage.closeAllConnections();
  process.exitCode = code;
};
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => stop());
for (const child of children) child.on("exit", (code) => stop(code ?? 0));
