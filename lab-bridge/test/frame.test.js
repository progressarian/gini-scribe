import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checksum,
  decodeFrame,
  encodeFrame,
  frameRecords,
  FrameReader,
  RecordAssembler,
} from "../src/astm/frame.js";
import { ACK, ENQ, EOT, ETB, ETX } from "../src/astm/constants.js";
import { allFixtures } from "./support/fixtures.js";

const reassemble = (frames) => {
  const assembler = new RecordAssembler();
  return frames.flatMap((buffer) => assembler.add(decodeFrame(buffer)));
};

test("checksum matches the manual's worked example: <STX>1Test<ETX> -> D4", () => {
  assert.equal(checksum(Buffer.from("1Test\x03", "latin1")), "D4");
  assert.deepEqual(encodeFrame(1, "Test"), Buffer.from("\x021Test\x03D4\r\n", "latin1"));
});

test("decodeFrame reads back what encodeFrame wrote, including ETB frames", () => {
  assert.deepEqual(decodeFrame(encodeFrame(3, "abc", false)), {
    valid: true,
    fn: 3,
    text: "abc",
    final: false,
  });
});

test("decodeFrame rejects a wrong checksum, frame number and missing terminator", () => {
  assert.match(decodeFrame(Buffer.from("\x021Test\x03D5\r\n", "latin1")).reason, /checksum/);
  assert.match(decodeFrame(Buffer.from("\x029Test\x03DC\r\n", "latin1")).reason, /frame number/);
  assert.match(decodeFrame(Buffer.from("\x021TestXD4\r\n", "latin1")).reason, /ETX or ETB/);
});

test("frame numbers run 1..7 then wrap to 0", () => {
  const frames = frameRecords(Array.from({ length: 10 }, (_, i) => `R|${i}`));
  assert.deepEqual(
    frames.map((frame) => decodeFrame(frame).fn),
    [1, 2, 3, 4, 5, 6, 7, 0, 1, 2],
  );
});

test("a record longer than 240 bytes is split into ETB middle frames and an ETX last frame", () => {
  const record = `C|1|I|${"x".repeat(600)}|G`;
  const frames = frameRecords([record]);
  const decoded = frames.map(decodeFrame);
  assert.equal(frames.length, 3);
  assert.deepEqual(
    decoded.map((f) => [f.text.length, f.final]),
    [
      [240, false],
      [240, false],
      [record.length + 1 - 480, true],
    ],
  );
  assert.equal(frames[0][frames[0].length - 5], ETB);
  assert.equal(frames[2][frames[2].length - 5], ETX);
  assert.deepEqual(reassemble(frames), [record]);
});

test("a record of exactly 240 bytes including CR stays one frame", () => {
  const record = "x".repeat(239);
  assert.equal(frameRecords([record]).length, 1);
  assert.equal(frameRecords([`${record}y`]).length, 2);
});

test("control characters can't be sent inside frame text", () => {
  assert.throws(() => frameRecords(["H|\x05"]), /control byte 0x5/);
});

test("every manual example survives framing byte for byte", () => {
  for (const { name, records } of allFixtures()) {
    assert.deepEqual(reassemble(frameRecords(records)), records, name);
  }
});

test("FrameReader splits a byte stream into controls and frames, across chunk boundaries", () => {
  const wire = Buffer.concat([
    Buffer.from([ENQ]),
    ...frameRecords(["H|\\^&", "L|1|N"]),
    Buffer.from([EOT, ACK]),
  ]);
  const reader = new FrameReader();
  const events = [];
  for (let i = 0; i < wire.length; i += 3) events.push(...reader.push(wire.subarray(i, i + 3)));
  assert.deepEqual(
    events.map((e) => (e.type === "frame" ? e.frame.text : e.byte)),
    [ENQ, "H|\\^&\r", "L|1|N\r", EOT, ACK],
  );
});

test("an ENQ or EOT inside a frame abandons it, as the sender has given up on it", () => {
  const reader = new FrameReader();
  const events = reader.push(Buffer.from("\x021Te\x04", "latin1"));
  assert.deepEqual(events, [{ type: "control", byte: EOT }]);
  assert.equal(reader.pending, null);
});

test("FrameReader reports a damaged frame instead of waiting forever", () => {
  const reader = new FrameReader();
  const [event] = reader.push(Buffer.from("\x021TestXD4\r\n", "latin1"));
  assert.equal(event.frame.valid, false);
  assert.equal(reader.pending, null);
});
