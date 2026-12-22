// Every tool Ask Gini has, and the one place that runs them for the agent loop.
import { AGENT_TOOLS, UI_TOOL_NAMES, buildClientAction, executeTool } from "./tools.js";
import { APP_TOOLS, BOOKING_READ_TOOLS, isBookingTool, runBookingTool } from "./bookingTools.js";

// Sent by app versions that can open booking sheets, pages and files from chat.
export const APP_CAPABILITY = "app_actions_v1";

const BASE_TOOLS = [...AGENT_TOOLS, ...BOOKING_READ_TOOLS];
const ALL_TOOLS = [...BASE_TOOLS, ...APP_TOOLS];

export const agentToolsFor = (canOpenApp) => (canOpenApp ? ALL_TOOLS : BASE_TOOLS);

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
