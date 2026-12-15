import { test, expect } from "@playwright/test";
import { handleError } from "../../server/utils/errorHandler.js";

const shown = (error) => {
  const out = {};
  const res = {
    status: (code) => {
      out.status = code;
      return res;
    },
    json: (body) => {
      out.body = body;
      return res;
    },
  };
  handleError(res, error, "Finalise pharmacy bill");
  return out;
};

test.describe("PH93 what staff see when a save fails", () => {
  test("a raw database error becomes a plain message", () => {
    const { status, body } = shown(
      Object.assign(
        new Error('new row for relation "secret_table" violates check constraint "secret_rule"'),
        { severity: "ERROR", code: "23514", detail: "Failing row contains (private)" },
      ),
    );
    expect(status).toBe(500);
    expect(body.error).toMatch(/^Something went wrong on the server/);
    expect(JSON.stringify(body)).not.toMatch(/secret|private|constraint/);
  });

  test("our own messages still reach the screen", () => {
    const own = shown(Object.assign(new Error("Add at least one medicine"), { status: 409 }));
    expect(own).toMatchObject({ status: 409, body: { error: "Add at least one medicine" } });
    const raised = shown(
      Object.assign(new Error("This record cannot be edited"), {
        severity: "ERROR",
        code: "P0001",
      }),
    );
    expect(raised.body.error).toBe("This record cannot be edited");
  });
});
