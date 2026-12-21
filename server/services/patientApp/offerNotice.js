import { createRequire } from "module";
import { notifyPatient, settleNotifications } from "./notifications.js";

const require = createRequire(import.meta.url);
let genie = null;
try {
  genie = require("../../genie-sync.cjs");
} catch {
  genie = null;
}

const TIMEOUT_MS = 6000;
export const OFFER_KIND = "service_offer";
const TITLE = "We have a time for you";
const TEXT = "We have a time for your booking request. Open Bookings in the app to accept it.";
const DO_NOT_MESSAGE = ["blocked", "consent"];

async function sendToChat(patientId) {
  if (!genie?.ensureConversation) return false;
  const conversation = await genie.ensureConversation({
    patientId: String(patientId),
    kind: "reception",
  });
  if (!conversation?.id) return false;
  const row = await genie.sendMessageToConversation({
    conversationId: conversation.id,
    message: TEXT,
    direction: "inbound",
    senderName: "Gini Reception",
    senderRole: "reception",
  });
  return !!row;
}

async function record(request) {
  await settleNotifications(OFFER_KIND, request.id);
  return notifyPatient(request.patient_id, {
    kind: OFFER_KIND,
    title: TITLE,
    message: `Your ${request.service_name} request has a time. Open it to see the time and accept.`,
    pushText: TEXT,
    data: { requestId: request.id },
  });
}

async function reach(request) {
  const push = await record(request);
  if (push.sent > 0) return "phone";
  if (DO_NOT_MESSAGE.includes(push.reason)) return "refused";
  return (await sendToChat(request.patient_id).catch(() => false)) ? "chat" : "none";
}

export const settleOfferNotice = (requestId) => settleNotifications(OFFER_KIND, requestId);

export async function notifyOffer(request) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve("none"), TIMEOUT_MS);
  });
  try {
    return await Promise.race([reach(request), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
