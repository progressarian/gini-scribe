import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildRecord,
  DEFAULT_DELIMITERS,
  escapeValue,
  parseDelimiters,
  parseMessage,
  parseRecord,
  splitMessages,
  unescapeValue,
} from "../src/astm/records.js";
import { allFixtures, loadFixture } from "./support/fixtures.js";

test("delimiters come from the header record", () => {
  assert.deepEqual(parseDelimiters("H|\\^&|||host"), DEFAULT_DELIMITERS);
  assert.deepEqual(parseDelimiters("H#~!$#host"), {
    field: "#",
    repeat: "~",
    component: "!",
    escape: "$",
  });
});

test("every manual example record parses and rebuilds byte for byte", () => {
  for (const { name, records } of allFixtures()) {
    const delimiters = parseDelimiters(records[0]);
    for (const text of records) {
      assert.equal(buildRecord(parseRecord(text, delimiters).fields, delimiters), text, name);
    }
  }
});

test("fields, components and repeats are numbered as in the manuals", () => {
  const [, query] = loadFixture("c311/01-ts-request.txt");
  const q = parseRecord(query);
  assert.equal(q.type, "Q");
  assert.deepEqual(q.components(3), ["", "", " 000002", "3", "50002", "002", "", "S1", "SC"]);
  assert.equal(q.value(5), "ALL");
  assert.equal(q.value(13), "O");

  const order = parseRecord(loadFixture("e411/02-ts-reply.txt")[2]);
  assert.deepEqual(order.repeats(5), ["^^^10^", "^^^30^2", "^^^40^"]);
  assert.equal(order.value(12), "A");
  assert.equal(order.value(26), "O");
});

test("escape sequences decode, and unknown ones are dropped as the manual says", () => {
  assert.equal(unescapeValue("a&F&b&S&c&R&d&E&e"), "a|b^c\\d&e");
  assert.equal(unescapeValue("x&Q&y"), "xy");
  assert.equal(unescapeValue("trailing&"), "trailing&");
  assert.equal(escapeValue("a|b^c\\d&e"), "a&F&b&S&c&R&d&E&e");
  assert.equal(unescapeValue(escapeValue("Na+ | K^ \\ 5&6")), "Na+ | K^ \\ 5&6");
});

test("an escaped delimiter inside a field doesn't split it", () => {
  const record = parseRecord(buildRecord(["C", "1", "L", escapeValue("Rack^5 | urgent"), "G"]));
  assert.equal(record.fields.length, 5);
  assert.equal(record.value(4), "Rack^5 | urgent");
});

test("buildRecord drops trailing undefined fields but keeps empty ones", () => {
  assert.equal(buildRecord(["L", "1", "N", undefined, undefined]), "L|1|N");
  assert.equal(buildRecord(["P", "1", "", ""]), "P|1||");
});

test("a result message becomes header -> patient -> order -> results with their comments", () => {
  const message = parseMessage(loadFixture("c311/04-results-normal.txt"));
  assert.equal(message.header.components(11).join("^"), "RSUPL^REAL");
  assert.equal(message.patients.length, 1);
  const [order] = message.patients[0].orders;
  assert.equal(order.comments.length, 1);
  assert.equal(order.results.length, 3);
  assert.deepEqual(
    order.results.map((r) => [r.record.value(4), r.comments.map((c) => c.value(4))]),
    [
      ["1.25", ["0"]],
      ["0.091", ["0"]],
      ["1.17", ["0"]],
    ],
  );
  assert.equal(message.terminator.value(3), "N");
});

test("queries and manufacturer records are collected", () => {
  assert.equal(parseMessage(loadFixture("e411/05-ts-request-rack.txt")).queries.length, 2);
  assert.equal(parseMessage(loadFixture("c311/09-record-tables.txt")).manufacturer.length, 1);
});

test("a result without an order is refused", () => {
  assert.throws(() => parseMessage(["H|\\^&", "R|1|^^^10/|1|", "L|1|N"]), /without an order/);
});

test("splitMessages separates back-to-back messages in one transmission", () => {
  const records = [
    ...loadFixture("c311/05-results-low.txt"),
    ...loadFixture("c311/06-results-qualitative.txt"),
  ];
  assert.deepEqual(
    splitMessages(records).map((m) => m.length),
    [6, 6],
  );
});
