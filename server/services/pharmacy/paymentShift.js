import { openShiftIdFor } from "../billing/cashShifts.js";

export async function shiftForPayments(client, ctx) {
  return ctx?.actorId ? openShiftIdFor(client, ctx.actorId) : null;
}
