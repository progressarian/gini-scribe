export const STX = 0x02;
export const ETX = 0x03;
export const EOT = 0x04;
export const ENQ = 0x05;
export const ACK = 0x06;
export const LF = 0x0a;
export const CR = 0x0d;
export const NAK = 0x15;
export const ETB = 0x17;

export const CONTROL = Object.freeze({ STX, ETX, EOT, ENQ, ACK, LF, CR, NAK, ETB });

export const MAX_FRAME_TEXT = 240;
export const MAX_RETRIES = 6;

export const FORBIDDEN_IN_TEXT = Object.freeze([
  0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x0a, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17,
]);

export const DEFAULT_TIMERS = Object.freeze({
  noResponseMs: 15000,
  busyRetryMs: 10000,
  contentionRetryMs: 1000,
  hostContentionWaitMs: 20000,
  receiveTimeoutMs: 15000,
});
