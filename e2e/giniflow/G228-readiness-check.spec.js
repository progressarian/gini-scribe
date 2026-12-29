import { test, expect } from "@playwright/test";
import { assertTestDatabase } from "../setup/guard.mjs";
import { readiness } from "../../server/services/slots/readiness.js";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);

const clientThat = (answers) => {
  let calls = 0;
  return {
    calls: () => calls,
    query: async () => {
      const answer = answers[Math.min(calls, answers.length - 1)];
      calls += 1;
      if (answer instanceof Error) throw answer;
      return { rows: [{ ok: answer }] };
    },
  };
};

test.describe("G228 readiness check", () => {
  test("a check that fails is not remembered as 'not ready'", async () => {
    const client = clientThat([new Error("connection timed out"), true]);
    const ready = readiness("SELECT TRUE AS ok");

    await expect(ready(client)).rejects.toThrow("connection timed out");
    expect(await ready(client)).toBe(true);
    expect(client.calls()).toBe(2);
  });

  test("an answer of 'not ready' is kept for a few seconds, then checked again", async () => {
    const client = clientThat([false]);
    const ready = readiness("SELECT FALSE AS ok");

    expect(await ready(client)).toBe(false);
    expect(await ready(client)).toBe(false);
    expect(client.calls()).toBe(1);
  });

  test("once ready, it never asks again", async () => {
    const client = clientThat([true]);
    const ready = readiness("SELECT TRUE AS ok");

    expect(await ready(client)).toBe(true);
    expect(await ready(client)).toBe(true);
    expect(client.calls()).toBe(1);
  });

  test("callers that arrive during a failing check all see the failure", async () => {
    const client = clientThat([new Error("statement timeout"), true]);
    const ready = readiness("SELECT TRUE AS ok");

    const results = await Promise.allSettled([ready(client), ready(client)]);
    expect(results.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await ready(client)).toBe(true);
  });
});
