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
    expect(status).toBe(400);
    expect(body.error).toMatch(/isn't allowed here/);
    expect(JSON.stringify(body)).not.toMatch(/secret|private|constraint/);
  });

  test("each kind of failure says what happened and what to do", () => {
    const raw = (code, extra = {}) =>
      Object.assign(new Error("secret_table"), { severity: "ERROR", code, ...extra });
    const cases = [
      [raw("21000"), 409, /on this list twice/],
      [raw("23505"), 409, /already been saved/],
      [raw("23503", { detail: 'Key is still referenced from table "x".' }), 409, /still use it/],
      [raw("23503"), 409, /no longer exists/],
      [raw("57014"), 503, /took too long/],
      [raw("53300"), 503, /server is busy/],
      [new Error("timeout exceeded when trying to connect"), 503, /server is busy/],
      [raw("42703"), 500, /fault in the app.*\(ref [0-9a-f]{8}\)$/],
      [new TypeError("Cannot read properties of undefined"), 500, /fault in the app/],
    ];
    for (const [error, status, text] of cases) {
      const out = shown(error);
      expect(out.status).toBe(status);
      expect(out.body.error).toMatch(text);
      expect(out.body.explained).toBe(true);
      expect(out.body.error).not.toMatch(/secret|undefined|administrator/);
    }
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
