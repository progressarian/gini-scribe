import fs from "fs";
import { test, expect, request } from "@playwright/test";
import { query, one } from "../helpers/db.mjs";
import { CONSULTANTS, PATIENTS, PIN, USERS } from "../fixtures/data.mjs";
import { API_URL } from "../setup/testEnv.mjs";
import { PAGE_CAPABILITIES, isPathHiddenForRole } from "../../src/config/routes.js";
import { hasAnyCapability, ROLES } from "../../shared/permissions.js";

const EXTRA_ROLES = [
  ROLES.MO,
  ROLES.RX_MO,
  ROLES.TECH,
  ROLES.MACHINE_TECH,
  ROLES.ECHO_TECH,
  ROLES.XRAY_TECH,
  ROLES.RX,
  ROLES.HEAD_OF_GROWTH,
  ROLES.GROWTH_MANAGER,
  ROLES.GROWTH_EXECUTIVE,
];
const extraUser = (role, i) => ({
  id: 9850 + i,
  name: `E2E Sweep ${role}`,
  short_name: `Sweep ${role}`,
  role,
});
const users = [
  ...Object.values(USERS).filter((u) => u.id !== USERS.obt_two.id),
  CONSULTANTS.banshali,
  ...EXTRA_ROLES.map(extraUser),
];

const pageUrl = (path) => (path === "/visit" ? `/visit?patient=${PATIENTS.general.id}` : path);

const PAGES = ["/", ...Object.keys(PAGE_CAPABILITIES).filter((p) => !p.includes(":"))];

const SKIP_CALL = [/^\/api\/auth\/refresh$/];
const ROW_LEVEL_REFUSALS = ["Not a CRM user"];
const LAUNCHER_GATED = { [ROLES.RX_MO]: ["/giniflow/station/mo"] };

const istDay = () => new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);

const assignToRxMo = async (rxMoId) => {
  const existing = await one(
    `SELECT id FROM giniflow_visits WHERE patient_id = $1 AND rx_mo_id = $2 AND visit_date = $3::date`,
    [PATIENTS.general.id, rxMoId, istDay()],
  );
  if (existing) return existing.id;
  return (
    await one(
      `INSERT INTO giniflow_visits (patient_id, visit_date, current_status, assigned_doctor_id, rx_mo_id)
       VALUES ($1, $2::date, 'vitals_done', $3, $4) RETURNING id`,
      [PATIENTS.general.id, istDay(), CONSULTANTS.rahul.id, rxMoId],
    )
  ).id;
};

test.describe.configure({ mode: "parallel" });

test.beforeAll(async () => {
  for (const [i, role] of EXTRA_ROLES.entries()) {
    const u = extraUser(role, i);
    await query(
      `INSERT INTO doctors (id, name, short_name, role, pin, is_active, assists_doctor_id)
       VALUES ($1, $2, $3, $4, $5, TRUE, $6)
       ON CONFLICT (id) DO UPDATE SET role = $4, pin = $5, is_active = TRUE, assists_doctor_id = $6`,
      [u.id, u.name, u.short_name, role, PIN, role === ROLES.RX_MO ? CONSULTANTS.rahul.id : null],
    );
  }
});

for (const user of users) {
  test(`${user.role}: no page it may open has a refused API call`, async ({ page }) => {
    test.setTimeout(15 * 60_000);
    const ctx = await request.newContext({ baseURL: API_URL });
    const login = await ctx.post("/api/auth/login", { data: { doctor_id: user.id, pin: PIN } });
    const session = await login.json();
    await ctx.dispose();
    expect(login.ok(), session.error).toBe(true);
    await page.addInitScript(
      ([token, refresh]) => {
        window.localStorage.setItem("gini_auth_token", token);
        window.localStorage.setItem("gini_refresh_token", refresh);
      },
      [session.access_token, session.refresh_token],
    );
    const rxMoVisit = user.role === ROLES.RX_MO ? await assignToRxMo(user.id) : null;
    const pages = PAGES.filter(
      (p) =>
        (!PAGE_CAPABILITIES[p] || hasAnyCapability(session.doctor, PAGE_CAPABILITIES[p])) &&
        !isPathHiddenForRole(user.role, p) &&
        !(LAUNCHER_GATED[user.role] || []).includes(p),
    );
    const refused = [];
    let current = "";
    page.on("response", async (r) => {
      if (r.status() !== 403) return;
      const url = new URL(r.url());
      if (!url.pathname.startsWith("/api/") || SKIP_CALL.some((s) => s.test(url.pathname))) return;
      const body = await r.json().catch(() => ({}));
      if (ROW_LEVEL_REFUSALS.includes(body.error)) return;
      refused.push({
        page: current,
        call: `${r.request().method()} ${url.pathname}`,
        code: body.code || body.error || "",
      });
    });
    for (const path of pages) {
      current = path;
      await page.goto(pageUrl(path)).catch(() => {});
      await page.waitForTimeout(3000);
    }
    if (rxMoVisit) {
      await query(`DELETE FROM giniflow_visit_events WHERE visit_id = $1`, [rxMoVisit]);
      await query(`DELETE FROM giniflow_visits WHERE id = $1`, [rxMoVisit]);
    }
    const out = process.env.RBAC_SWEEP_OUT;
    if (out) fs.appendFileSync(out, JSON.stringify({ role: user.role, pages, refused }) + "\n");
    expect(refused).toEqual([]);
  });
}
