import { Queue, Worker } from "bullmq";
import {
  createProducerConnection,
  createWorkerConnection,
  queueEnabled,
  queuePrefix,
} from "../../config/queue.js";

const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: 5,
  backoff: { type: "exponential", delay: 2000 },
  removeOnComplete: { age: 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600 },
});
const ERROR_LOG_INTERVAL_MS = 60000;
const ENQUEUE_TIMEOUT_MS = 2000;

const queues = new Map();
const workers = [];
const workerConnections = [];
const lastLogged = new Map();
let producer = null;

function logConnectionError(scope, error) {
  const key = `${scope}:${error.code || error.message}`;
  const now = Date.now();
  if (now - (lastLogged.get(key) || 0) < ERROR_LOG_INTERVAL_MS) return;
  lastLogged.set(key, now);
  console.error(`[Queue] ${scope} connection error:`, error.code || error.message);
}

export function queueClient() {
  if (!queueEnabled()) throw new Error("Background queue is not configured");
  if (!producer) {
    producer = createProducerConnection();
    producer.on("error", (error) => logConnectionError("producer", error));
  }
  return producer;
}

export function queueReady(timeoutMs = 2000) {
  const client = queueClient();
  if (client.status === "ready") return Promise.resolve(client);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      client.off("ready", onReady);
      reject(new Error("Background queue is not reachable"));
    }, timeoutMs);
    const onReady = () => {
      clearTimeout(timer);
      resolve(client);
    };
    client.once("ready", onReady);
  });
}

export function queueFor(name) {
  if (!queues.has(name)) {
    queues.set(
      name,
      new Queue(name, {
        connection: queueClient(),
        prefix: queuePrefix(),
        defaultJobOptions: DEFAULT_JOB_OPTIONS,
      }),
    );
  }
  return queues.get(name);
}

export async function enqueue(queueName, jobName, payload, { jobId, delay } = {}) {
  await queueReady(ENQUEUE_TIMEOUT_MS);
  return queueFor(queueName).add(jobName, payload, {
    ...(jobId ? { jobId: String(jobId) } : {}),
    ...(delay ? { delay } : {}),
  });
}

export async function scheduleEvery(queueName, jobName, everyMs, payload = {}) {
  await queueReady(ENQUEUE_TIMEOUT_MS);
  return queueFor(queueName).upsertJobScheduler(
    jobName,
    { every: everyMs },
    { name: jobName, data: payload, opts: { attempts: 1 } },
  );
}

export function registerWorker(queueName, processors, { concurrency = 1 } = {}) {
  const connection = createWorkerConnection();
  connection.on("error", (error) => logConnectionError(`worker ${queueName}`, error));
  const worker = new Worker(
    queueName,
    async (job) => {
      const run = processors[job.name];
      if (!run) throw new Error(`No handler for ${queueName}/${job.name}`);
      return run(job);
    },
    { connection, prefix: queuePrefix(), concurrency },
  );
  worker.on("failed", (job, error) =>
    console.error(
      `[Queue] ${queueName}/${job?.name} #${job?.id} failed (attempt ${job?.attemptsMade}):`,
      error.message,
    ),
  );
  worker.on("error", (error) => logConnectionError(`worker ${queueName}`, error));
  workers.push(worker);
  workerConnections.push(connection);
  return worker;
}

export async function closeQueues() {
  await Promise.allSettled(workers.splice(0).map((worker) => worker.close()));
  await Promise.allSettled([...queues.values()].map((queue) => queue.close()));
  queues.clear();
  workerConnections.splice(0).forEach((connection) => connection.disconnect());
  if (producer) {
    producer.disconnect();
    producer = null;
  }
}
