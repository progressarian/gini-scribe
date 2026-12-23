// Every tool Ask Gini has, and the one place that runs them for the agent loop.
import { AGENT_TOOLS, UI_TOOL_NAMES, buildClientAction, executeTool } from "./tools.js";
import {
  ACCOUNT_READ_TOOLS,
  APP_TOOLS,
  APP_TOOLS_V2,
  BOOKING_READ_TOOLS,
  BOOKING_READ_TOOLS_V2,
  isBookingTool,
  runBookingTool,
} from "./bookingTools.js";

// Sent by app versions that can open booking sheets, pages and files from chat.
export const APP_CAPABILITY = "app_actions_v1";
// Sent by app versions that also have the missed-visit booking screen, the
// department and doctor list, and popups that open already filled.
export const APP_CAPABILITY_V2 = "app_actions_v2";

// 0: no popups, 1: the first popups, 2: everything. The level picks the tools,
// the prompt, and what the booking tools put in their actions.
export const appLevelOf = (capabilities) => {
  const sent = Array.isArray(capabilities) ? capabilities : [];
  if (sent.includes(APP_CAPABILITY_V2)) return 2;
  return sent.includes(APP_CAPABILITY) ? 1 : 0;
};

const BASE_TOOLS = [...AGENT_TOOLS, ...BOOKING_READ_TOOLS, ...ACCOUNT_READ_TOOLS];
const TOOLS_BY_LEVEL = [
  BASE_TOOLS,
  [...BASE_TOOLS, ...APP_TOOLS],
  [...BASE_TOOLS, ...BOOKING_READ_TOOLS_V2, ...APP_TOOLS_V2],
];

// level may also be the old true/false "can open the app".
export const agentToolsFor = (level) => TOOLS_BY_LEVEL[Number(level)] ?? BASE_TOOLS;

export async function runAgentTool(name, input, ctx, messages) {
  if (isBookingTool(name)) return runBookingTool(name, input, ctx);
  if (UI_TOOL_NAMES.has(name)) {
    const built = buildClientAction(name, input, messages);
    if (!built) return { result: { error: `Unknown tool: ${name}` } };
    return { result: built.ack, action: built.clientAction, answersNow: true };
  }
  const result = await executeTool(name, input, ctx);
  // Saved straight to the database, so the app only needs to refresh its data.
  if (name === "create_health_log" && result?.ok === true)
    return {
      result,
      action: { type: "log_saved", logType: input.type || "unknown", date: input.date || null },
      answersNow: true,
    };
  return { result };
}
