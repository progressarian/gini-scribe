export const QUEUES = Object.freeze({
  SYSTEM: "system",
  LAB: "lab",
});

export const JOBS = Object.freeze({
  WORKER_HEARTBEAT: "worker-heartbeat",
  LAB_RESULTS_PROCESS: "lab-results.process",
  LAB_RESULTS_RERESOLVE: "lab-results.reresolve",
  LAB_INTAKE_SWEEP: "lab-intake.sweep",
  LAB_MAP_IMPORT: "lab-map.import",
  LAB_BRIDGE_MONITOR: "lab-bridge.monitor",
});
