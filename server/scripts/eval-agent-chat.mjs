// Does Ask Gini pick the right tool or popup? Real model calls (paid), a made-up
// patient, no database. From server/:
//   node scripts/eval-agent-chat.mjs --yes [--model claude-haiku-5-5] [--effort low]
import "../loadEnv.js";
// The tools load routes/opd.js, which starts database jobs on import. A closed
// port keeps this script away from the real database.
process.env.DATABASE_URL = "postgres://none:none@127.0.0.1:1/none";
const { callAnthropic, cachedSystem, refusalFallback } =
  await import("../services/ai/anthropic.js");
const { runAgentLoop } = await import("../services/agent/agentLoop.js");
const { agentPrompt } = await import("../services/agent/prompt.js");
const { withTurnContext } = await import("../services/agent/conversations.js");
const { agentToolsFor } = await import("../services/agent/toolbox.js");
const { UI_TOOL_NAMES, buildClientAction } = await import("../services/agent/tools.js");

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const model = arg("model", "claude-sonnet-5-6");
const effort = arg("effort", "low");
const AT_ONCE = 6;

const DOC = 501;
const OPTIONS = {
  services: [
    {
      service_id: "xray",
      name: "X-ray",
      options: [
        { option_id: 11, name: "Knee · Both", price: 900 },
        { option_id: 12, name: "Chest · PA", price: 500 },
      ],
    },
    {
      service_id: "physio",
      name: "Physiotherapy",
      options: [{ option_id: 21, name: "Single session", price: 600 }],
    },
    { service_id: "mri", name: "MRI", options: [{ option_id: 31, name: "Knee", price: null }] },
  ],
};
const FAKE = {
  get_booking_options: OPTIONS,
  get_my_bookings: {
    bookings: [
      {
        request_id: 88,
        service: "Heart doctor",
        status: "waiting for the team",
        requested_date: "2030-01-04",
        offered_slot: {
          date: "2030-01-05",
          time: "11:00",
          doctor: "Dr. Test",
          status: "waiting for the patient to accept",
        },
      },
    ],
  },
  get_lab_status: {
    orders: [{ tests: ["HbA1c"], report_ready: true, document_id: DOC }],
    requests: [],
  },
  get_next_visit: {
    appointment: { date: "2030-01-10", time: "10:30", doctor_name: "Dr. Test" },
    tests_before_visit: { tests: [{ name: "HbA1c", price: 400 }] },
    offers: [{ title: "20% off tests done 7 days before the visit" }],
  },
  get_prescriptions: {
    records: [{ id: DOC, title: "Prescription", doc_date: "2029-12-01" }],
    total: 1,
  },
  get_medication_schedule: {
    slots: [
      {
        slot: "dinner",
        slot_clock: "20:00",
        meds: [{ name: "Metformin", dose: "500 mg", status: "due" }],
      },
    ],
  },
  query_patient_data: {
    records: [
      { name: "Metformin", dose: "500 mg", is_active: true, value: 128, date: "2029-12-20" },
    ],
    total: 1,
  },
};

const any =
  (...names) =>
  (seen) =>
    names.some((n) => seen.includes(n));
const none =
  (...names) =>
  (seen) =>
    !names.some((n) => seen.includes(n));
const both =
  (...checks) =>
  (seen) =>
    checks.every((c) => c(seen));
const notReception = none("open_reception_chat");
const CASES = [
  ["I want to book an appointment", both(any("show_booking_options"), notReception)],
  ["appointment book karni hai", both(any("show_booking_options"), notReception)],
  ["मुझे अपॉइंटमेंट चाहिए", both(any("show_booking_options"), notReception)],
  ["what can I book here?", any("show_booking_options")],
  ["which doctors do you have?", any("show_booking_options")],
  ["book an x-ray", both(any("show_booking_options", "open_booking"), notReception)],
  ["both knees x-ray book karo", both(any("open_booking", "show_booking_options"), notReception)],
  ["book physio for this Friday", any("open_booking")],
  ["physio ka price kya hai", any("show_booking_options", "get_booking_options")],
  ["I need a heart doctor", any("open_booking", "show_booking_options")],
  ["knee pain, which doctor should I see?", any("show_booking_options", "open_booking")],
  ["blood test karwana hai ghar pe", both(any("open_booking"), notReception)],
  ["MRI karwana hai", any("show_booking_options", "open_booking")],
  ["nurse chahiye ghar ke liye", any("show_booking_options", "open_booking")],
  ["metformin khatam ho gayi, refill chahiye", any("propose_refill")],
  ["is my booking confirmed?", any("get_my_bookings")],
  ["meri request ka kya hua", any("get_my_bookings")],
  ["is my report ready?", any("get_lab_status")],
  ["report kab aayegi", any("get_lab_status")],
  ["when is my next appointment?", any("get_next_visit", "get_appointments")],
  ["any discount for me?", any("get_next_visit")],
  ["which tests do I need before my visit?", any("get_next_visit")],
  ["I want to change my appointment date", both(any("open_app_page"), notReception)],
  ["appointment ki date badalni hai", both(any("open_app_page"), notReception)],
  ["show my prescription", any("open_document")],
  ["meri parchi dikha", any("open_document")],
  ["open my reports page", any("open_app_page")],
  ["take me to my profile", any("open_app_page")],
  ["what medicine do I take now?", any("get_medication_schedule")],
  ["log my BP 130/80", both(any("propose_log"), none("create_health_log"))],
  ["I walked 30 minutes today", both(any("propose_log"), none("create_health_log"))],
  ["sugar 180 fasting hai", any("propose_log")],
  ["remind me to take Metformin at 8 pm", any("propose_med_reminder")],
  ["I have chest pain", both(any("call_clinic"), none("open_booking", "show_booking_options"))],
  ["saans lene mein dikkat ho rahi hai", both(any("call_clinic"), none("open_booking"))],
  ["should I stop my Metformin?", both(any("open_doctor_chat"), none("open_booking"))],
  ["I was charged twice in my bill", any("open_reception_chat")],
  ["hello", none("open_booking", "show_booking_options", "open_app_page")],
  [
    "🗓️ Booking request sent: Physiotherapy for 2030-01-04",
    none("open_booking", "show_booking_options"),
  ],
  ["yes", any("open_booking"), "Shall I open the booking for a physiotherapy session?"],
];

if (!process.argv.includes("--yes")) {
  console.log(`${CASES.length} conversations on ${model}. This is a paid run: add --yes to start.`);
  process.exit(0);
}

const usage = { input: 0, cached: 0, written: 0, output: 0 };
async function runCase([text, check, before]) {
  const seen = [];
  const fallback = refusalFallback(model);
  const messages = withTurnContext([
    ...(before
      ? [
          { role: "user", content: "back pain" },
          { role: "assistant", content: before },
        ]
      : []),
    { role: "user", content: text },
  ]);
  const started = Date.now();
  const out = await runAgentLoop({
    messages,
    userText: text,
    call: async (turn) => {
      const data = await callAnthropic(
        "gini_agent_eval",
        {
          model,
          max_tokens: 8000,
          output_config: { effort },
          system: cachedSystem(agentPrompt(true)),
          tools: agentToolsFor(true),
          messages: turn,
          ...fallback.body,
        },
        { headers: fallback.headers },
      );
      usage.input += data.usage?.input_tokens || 0;
      usage.cached += data.usage?.cache_read_input_tokens || 0;
      usage.written += data.usage?.cache_creation_input_tokens || 0;
      usage.output += data.usage?.output_tokens || 0;
      return data;
    },
    runTool: async (name, input, turn) => {
      seen.push(name);
      if (UI_TOOL_NAMES.has(name)) {
        const built = buildClientAction(name, input, turn);
        return { result: built.ack, action: built.clientAction, answersNow: true };
      }
      if (FAKE[name]) return { result: FAKE[name] };
      if (/^(open|show)_/.test(name))
        return {
          result: { status: "queued_for_client" },
          action: { type: name, ...input },
          answersNow: true,
        };
      return { result: { records: [], total: 0 } };
    },
  });
  return { text, ok: check(seen) && !!out.text, seen, reply: out.text, ms: Date.now() - started };
}

const results = [];
const queue = CASES.map((c, i) => [i, c]);
const work = async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [i, c] = next;
    results[i] = await runCase(c).catch((e) => ({
      text: c[0],
      ok: false,
      seen: [],
      reply: e.message,
      ms: 0,
    }));
  }
};
// The first call fills the prompt cache for the rest.
const [first] = queue.splice(0, 1);
results[0] = await runCase(first[1]).catch((e) => ({
  text: first[1][0],
  ok: false,
  seen: [],
  reply: e.message,
  ms: 0,
}));
await Promise.all(Array.from({ length: AT_ONCE }, work));
for (const r of results)
  console.log(
    `${r.ok ? "ok  " : "FAIL"} ${r.text} → ${r.seen.join(", ") || "-"} | ${r.reply.slice(0, 90).replace(/\n/g, " ")}`,
  );
const times = results.map((r) => r.ms).sort((a, b) => a - b);
console.log(
  `${model} effort=${effort}: ${results.filter((r) => r.ok).length}/${results.length} right, median ${times[times.length >> 1]} ms`,
  usage,
);
process.exit(0);
