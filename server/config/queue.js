import IORedis from "ioredis";

const DEFAULT_PREFIX = "gini-local";

export const queueUrl = () => process.env.VALKEY_URL || "";

export const queueEnabled = () => Boolean(queueUrl());

export const queuePrefix = () => process.env.QUEUE_PREFIX || DEFAULT_PREFIX;

export function createProducerConnection() {
  return new IORedis(queueUrl(), {
    family: 0,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 5000,
    lazyConnect: false,
  });
}

export function createWorkerConnection() {
  return new IORedis(queueUrl(), {
    family: 0,
    maxRetriesPerRequest: null,
    connectTimeout: 10000,
  });
}
