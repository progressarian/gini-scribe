import ExcelJS from "exceljs";
import { test, expect } from "@playwright/test";
import { apiAs } from "../../helpers/auth.mjs";
import { LAB_ONLY_DOCTOR, doctorLabel } from "../../../shared/labOnly.js";
import { DAY1, DAY2, WINDOW, db, dropSheet, seedSheet } from "./patient-sheet-seed.mjs";

const { listPatientSheet } = await import("../../../server/services/billing/patientSheet.js");
const { billingDashboard } = await import("../../../server/services/billing/dashboard.js");
const { headOfLine, sheetColumns } = await import("../../../shared/patientSheet.js");

const BASE = "/api/billing/patient-sheet";
let seed;

const sheet = (extra = {}) => listPatientSheet({ ...WINDOW, q: seed.tag, ...extra }, db);
const rowOf = (data, name) => data.rows.find((row) => row.cells.patient_name.includes(name)).cells;

async function call(role, route = "", params = {}) {
  const api = await apiAs(role);
  const response = await api.get(`${BASE}${route}`, { params: { ...WINDOW, ...params } });
  const answer = { status: response.status(), body: await response.body() };
  await api.dispose();
  return answer;
}

test.describe.serial("PS-01 OPD master sheet API", () => {
  test.beforeAll(async () => {
    test.setTimeout(180000);
    seed = await seedSheet();
  });
  test.afterAll(async () => {
    if (seed) await dropSheet(seed);
  });

  test("1. a patient's two bills on one day are one row with each charge in its column", async () => {
    const data = await sheet({ from: DAY1, to: DAY1 });
    expect(data.total.count).toBe(2);
    const cells = rowOf(data, "SheetA");
    expect(cells.bill_no.split(", ").sort()).toEqual(
      [seed.made.a.bill_no, seed.made.b.bill_no].sort(),
    );
    expect(cells).toMatchObject({
      charge_blood_tests: 25000,
      charge_abi: 40000,
      charge_vpt: 30000,
      charge_x_ray: 35000,
      charge_bhansali_fee: 50000,
      charge_combined: 80000,
      charge_misc: 80000,
      charge_total: 340000,
      x_ray_count: 1,
      visit_type: "New",
      month: "Mar 2025",
    });
    expect(cells.misc_detail).toContain("Ankle brace");
    expect(cells.x_ray_type).toContain("X-RAY CHEST");
    expect(data.total.used).toContain("charge_combined");
  });

  test("2. discount, payments, pending and net revenue balance", async () => {
    const cells = rowOf(await sheet(), "SheetA");
    expect(cells).toMatchObject({
      discount_misc: 8000,
      discount_total: 8000,
      net_misc: 72000,
      discount_codes: seed.ids.code,
      pay_cash: 100000,
      pay_upi_bharatpe: 52000,
      received: 152000,
      net_revenue: 332000,
      pending: 180000,
      check: "OK",
    });
  });

  test("3. check-in, check-out and test status come from the floor", async () => {
    expect(rowOf(await sheet(), "SheetA")).toMatchObject({
      check_in: "09:10",
      check_out: "12:45",
      status_abi: "Reported",
      status_fundus: "Declined",
      status_vpt: "",
    });
  });

  test("4. a credit note subtracts on its own date and totals match the dashboard", async () => {
    const note = await sheet({ from: DAY2, to: DAY2 });
    expect(note.rows).toHaveLength(1);
    expect(note.rows[0].cells).toMatchObject({
      net_revenue: -50000,
      charge_total: -50000,
      check: "OK",
    });
    const scoped = { ...WINDOW, sub_category: seed.ids.pensioner };
    const [mine, dashboard] = await Promise.all([
      listPatientSheet(scoped, db),
      billingDashboard({ ...scoped, refresh: "1" }, db, { today: "2026-11-03" }),
    ]);
    expect(mine.total.cells.net_revenue).toBe(dashboard.total.net_revenue);
    expect(mine.total.cells.discount_total).toBe(dashboard.total.discount);
    expect(mine.total.cells.check).toBe("OK");
  });

  test("5. the grand total covers every page and equals the sum of the rows", async () => {
    const all = await sheet({ page_size: 100 });
    const second = await sheet({ page_size: 25, page: 2 });
    expect(second.rows).toHaveLength(0);
    expect(second.total.cells).toEqual(all.total.cells);
    for (const key of ["charge_total", "discount_total", "received", "pending", "net_revenue"]) {
      expect(all.rows.reduce((sum, row) => sum + row.cells[key], 0)).toBe(all.total.cells[key]);
    }
  });

  test("6. filters keep whole patient days", async () => {
    const byMode = await sheet({ mode: "upi" });
    expect(byMode.rows).toHaveLength(1);
    expect(byMode.rows[0].cells.charge_total).toBe(340000);
    expect((await sheet({ payment: "partial" })).total.count).toBe(1);
    expect((await sheet({ visit_type: "follow_up" })).total.count).toBe(0);
    expect((await sheet({ visit_type: "new" })).total.count).toBe(3);
  });

  test("6b. several choices in one filter match any of them", async () => {
    const count = async (extra) => (await sheet(extra)).total.count;
    const { pensioner } = seed.ids;
    expect(await count({ mode: "upi" })).toBe(1);
    const cashOrUpi = await sheet({ mode: "cash,upi" });
    expect(cashOrUpi.total.count).toBe(await count({ mode: "cash" }));
    expect(cashOrUpi.filters.mode).toEqual(["cash", "upi"]);
    expect(await count({ mode: "upi,card" })).toBe(1);
    expect(await count({ mode: "card,neft" })).toBe(0);
    expect(await count({ visit_type: "new,follow_up" })).toBe(3);
    const [partial, paid, both] = await Promise.all(
      ["partial", "paid", "partial,paid"].map((payment) => count({ payment })),
    );
    expect(both).toBe(partial + paid);
    expect(await count({ sub_category: `${pensioner},no_such_code` })).toBe(
      await count({ sub_category: pensioner }),
    );
    expect(await count({ sub_category: "no_such_code" })).toBe(0);
    const { rows } = await db.query(
      `SELECT DISTINCT COALESCE(consultant_id, 0) AS id FROM bills WHERE id = ANY($1::uuid[])`,
      [[seed.made.a.id, seed.made.b.id, seed.made.c.id]],
    );
    const known = rows.map((row) => row.id).filter(Boolean);
    for (const id of known) {
      expect(await count({ consultant: `${id},2147483647` })).toBe(await count({ consultant: id }));
    }
    for (const bad of [
      { mode: "upi,bitcoin" },
      { visit_type: "new,old" },
      { consultant: "1,abc" },
      { payment: "paid,maybe" },
    ]) {
      expect((await call("admin", "", bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect((await call("admin", "/export", { q: seed.tag, mode: "cash,upi" })).status).toBe(200);
  });

  test("7. lines are placed by name when the item has no test link", () => {
    const place = (name, group_name, machines = [], kind = "other") =>
      headOfLine({ name, group_name, kind }, machines);
    expect(place("ANKLE AP/LAT", "Radiology")).toBe("x_ray");
    expect(place("X-RAYFOOT AP", "Radiology")).toBe("x_ray");
    expect(place("USG KUB", "Radiology")).toBe("misc");
    expect(place("ESTRADIOL (E2)", "Pathology")).toBe("blood_tests");
    expect(place("TMT", "Machine tests", ["tmt"], "test")).toBe("misc");
  });

  test("8. only billing-report roles can open or export it; bad input is refused", async () => {
    for (const role of ["reception", "auditor"]) {
      expect((await call(role)).status).toBe(403);
      expect((await call(role, "/export")).status).toBe(403);
    }
    expect((await call("admin")).status).toBe(200);
    expect((await call("admin", "", { from: DAY2, to: DAY1 })).status).toBe(400);
    expect((await call("admin", "", { bill_no: "x" })).status).toBe(400);
  });

  test("9. the Excel file has the group row, the rows and the grand total", async () => {
    const file = await call("admin", "/export", { q: seed.tag });
    expect(file.status).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(file.body);
    const ws = workbook.getWorksheet("OPD master sheet");
    const heads = ws.getRow(2).values;
    const net = heads.indexOf("Net Revenue");
    expect(ws.getCell(1, 1).value).toBe("Patient");
    expect(ws.getCell(1, heads.indexOf("Consultation charges")).value).toBe("Charges");
    expect(ws.getCell(3, heads.indexOf("Date")).value).toBeInstanceOf(Date);
    const last = ws.getRow(ws.rowCount);
    expect(last.getCell(1).value).toBe("Grand Total");
    expect(last.getCell(net).value).toBe((await sheet()).total.cells.net_revenue / 100);
    expect(ws.rowCount).toBe(6);
  });

  test("10. the tests-only doctor reads Lab, and Health ID and Week are not columns", async () => {
    expect(doctorLabel(`Dr. Anil Bhansali, ${LAB_ONLY_DOCTOR}`)).toBe("Dr. Anil Bhansali, Lab");
    expect(doctorLabel(null)).toBe(null);
    const headers = sheetColumns([]).map((column) => column.label);
    expect(headers).not.toContain("Health ID");
    expect(headers).not.toContain("Week");
    const { rows: added } = await db.query(
      `INSERT INTO doctors (name, role, pin, is_active)
       SELECT $1::text, 'consultant', 'x', TRUE
        WHERE NOT EXISTS (SELECT 1 FROM doctors WHERE name = $1::text) RETURNING id`,
      [LAB_ONLY_DOCTOR],
    );
    try {
      await db.query(
        `UPDATE bills SET consultant_id = (SELECT id FROM doctors WHERE name = $2 LIMIT 1) WHERE id = $1`,
        [seed.made.b.id, LAB_ONLY_DOCTOR],
      );
      const { doctor } = rowOf(await sheet(), "SheetA");
      expect(doctor).toMatch(/\bLab\b/);
      expect(doctor).not.toContain("Hospital Admin");
    } finally {
      await db.query(`UPDATE bills SET consultant_id = NULL WHERE id = $1`, [seed.made.b.id]);
      if (added.length) await db.query(`DELETE FROM doctors WHERE id = $1`, [added[0].id]);
    }
  });
});
