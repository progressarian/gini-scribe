import { test, expect } from "@playwright/test";
import { apiAs } from "../helpers/auth.mjs";
import { query } from "../helpers/db.mjs";
import { PATIENTS } from "../fixtures/data.mjs";

const patient = PATIENTS.general;
const ids = {};

const call = async (role, method, path, data) => {
  const api = await apiAs(role);
  const response = await api[method](`/api${path}`, data === undefined ? {} : { data });
  const type = response.headers()["content-type"] || "";
  const body = type.includes("application/pdf")
    ? await response.body()
    : await response.json().catch(() => null);
  return { status: response.status(), body, type };
};

const pageCount = (pdf) => (pdf.toString("latin1").match(/\/Type \/Page\b/g) || []).length;

const cleanUp = async () => {
  if (ids.visit) await query(`DELETE FROM giniflow_visits WHERE id = $1`, [ids.visit]);
  await query(`DELETE FROM giniflow_test_catalog WHERE test_name LIKE 'LL01%'`);
  await query(`DELETE FROM lab_report_catalog WHERE name LIKE 'LL01%'`);
  await query(`DELETE FROM lab_sample_types WHERE name LIKE 'LL01%'`);
  await query(`UPDATE lab_label_settings SET font_size = 7 WHERE id`);
};

test.describe.serial("LL01 sample labels: admin settings and collection-room printing", () => {
  test.beforeAll(async () => {
    await cleanUp();
    const type = Object.fromEntries(
      (await query(`SELECT suffix, id FROM lab_sample_types`)).rows.map((r) => [r.suffix, r.id]),
    );
    ids.types = type;
    const homa = (
      await query(`INSERT INTO lab_report_catalog (name) VALUES ('LL01 HOMA IR') RETURNING id`)
    ).rows[0].id;
    const cbc = (
      await query(`INSERT INTO lab_report_catalog (name) VALUES ('LL01 CBC') RETURNING id`)
    ).rows[0].id;
    await query(`INSERT INTO lab_report_sample_types VALUES ($1, $2), ($1, $3), ($4, $5)`, [
      homa,
      type.S,
      type.F,
      cbc,
      type.W,
    ]);
    ids.visit = (
      await query(
        `INSERT INTO giniflow_visits (patient_id, visit_date) VALUES ($1, CURRENT_DATE) RETURNING id`,
        [patient.id],
      )
    ).rows[0].id;
    ids.order = (
      await query(`INSERT INTO giniflow_lab_orders (visit_id) VALUES ($1) RETURNING id`, [
        ids.visit,
      ])
    ).rows[0].id;
    await query(
      `INSERT INTO giniflow_lab_order_tests (lab_order_id, test_name)
       VALUES ($1, 'LL01 HOMA IR'), ($1, 'LL01 CBC'), ($1, 'LL01 Unmapped Test')`,
      [ids.order],
    );
  });

  test.afterAll(cleanUp);

  test("1. only admin and lab admin reach the label settings", async () => {
    expect((await call("lab", "get", "/lab-labels/settings")).status).toBe(403);
    expect((await call("reception", "get", "/lab-labels/sample-types")).status).toBe(403);
    const settings = await call("lab_admin", "get", "/lab-labels/settings");
    expect(settings.status).toBe(200);
    expect(settings.body).toMatchObject({ widthMm: 50, heightMm: 25, floorCasePrefix: "L" });
    ids.settings = settings.body;
  });

  test("2. admin changes the label and previews it at the exact sticker size", async () => {
    const { updatedAt, ...current } = ids.settings;
    const refused = await call("admin", "put", "/lab-labels/settings", {
      ...current,
      floorCasePrefix: "G",
      expectedUpdatedAt: updatedAt,
    });
    expect(refused.status).toBe(400);
    const saved = await call("admin", "put", "/lab-labels/settings", {
      ...current,
      fontSize: 7.5,
      expectedUpdatedAt: updatedAt,
    });
    expect(saved.status).toBe(200);
    expect(saved.body.fontSize).toBe(7.5);
    const stale = await call("admin", "put", "/lab-labels/settings", {
      ...current,
      expectedUpdatedAt: updatedAt,
    });
    expect(stale.status).toBe(409);
    const preview = await call("admin", "post", "/lab-labels/preview.pdf", current);
    expect(preview.type).toContain("application/pdf");
    expect(preview.body.toString("latin1")).toMatch(/\/MediaBox \[0 0 141\.73\d* 70\.86\d*\]/);
  });

  test("3. sample types are added, refused when the suffix clashes, and audited", async () => {
    const created = await call("lab_admin", "post", "/lab-labels/sample-types", {
      name: "LL01 Citrate",
      suffix: "c",
      tubeHex: "#7b3fa0",
      defaultStickers: 2,
    });
    expect(created.status).toBe(200);
    expect(created.body.suffix).toBe("C");
    expect(created.body.tubeHex).toBe("#7B3FA0");
    const badHex = await call("lab_admin", "post", "/lab-labels/sample-types", {
      name: "LL01 Bad colour",
      suffix: "BC",
      tubeHex: "purple",
      defaultStickers: 1,
    });
    expect(badHex.status).toBe(400);
    const clash = await call("lab_admin", "post", "/lab-labels/sample-types", {
      name: "LL01 Clash",
      suffix: "S",
      defaultStickers: 1,
    });
    expect(clash.status).toBe(409);
    expect(clash.body.error).toContain("Serum");
    const off = await call(
      "lab_admin",
      "post",
      `/lab-labels/sample-types/${created.body.id}/active`,
      {
        active: false,
        expectedUpdatedAt: created.body.updatedAt,
      },
    );
    expect(off.body.isActive).toBe(false);
    const audit = await query(
      `SELECT action FROM lab_catalog_audit WHERE entity = 'sample_type' AND entity_id = $1 ORDER BY id`,
      [String(created.body.id)],
    );
    expect(audit.rows.map((r) => r.action)).toEqual(["create", "deactivate"]);
  });

  test("4. the collection room gets one tube per sample type and a case number", async () => {
    expect(
      (await call("reception", "post", `/giniflow/stations/lab/labels/order/${ids.order}/prepare`))
        .status,
    ).toBe(403);
    const plan = await call(
      "lab",
      "post",
      `/giniflow/stations/lab/labels/order/${ids.order}/prepare`,
    );
    expect(plan.status).toBe(200);
    expect(plan.body.caseNo).toMatch(/^L\d{5}$/);
    expect(plan.body.patient.healthId).toBe(patient.health_id);
    const bySuffix = Object.fromEntries(plan.body.samples.map((s) => [s.sampleType.suffix, s]));
    expect(Object.keys(bySuffix).sort()).toEqual(["F", "S", "W"]);
    expect(bySuffix.W.accessionNo).toBe(`${plan.body.caseNo}-W`);
    expect(plan.body.unassigned).toEqual(["LL01 Unmapped Test"]);
    expect(plan.body.sampleTypes.map((t) => t.suffix)).toContain("U");
    ids.plan = plan.body;
  });

  test("5. an unmapped test is placed on a tube by the technician", async () => {
    const assigned = await call(
      "lab",
      "post",
      `/giniflow/stations/lab/labels/order/${ids.order}/assign`,
      {
        testName: "LL01 Unmapped Test",
        sampleTypeId: ids.types.U,
      },
    );
    expect(assigned.status).toBe(200);
    expect(assigned.body.unassigned).toEqual([]);
    const urine = assigned.body.samples.find((s) => s.sampleType.suffix === "U");
    expect(urine.tests).toEqual(["LL01 Unmapped Test"]);
    ids.plan = assigned.body;
  });

  test("6. printing returns one page per sticker and a reprint needs a reason", async () => {
    const [first, second] = ids.plan.samples;
    const printed = await call("lab", "post", "/giniflow/stations/lab/labels/print", {
      samples: [
        { id: first.id, copies: 2 },
        { id: second.id, copies: 1 },
      ],
    });
    expect(printed.status).toBe(200);
    expect(printed.type).toContain("application/pdf");
    expect(pageCount(printed.body)).toBe(3);
    const noReason = await call("lab", "post", "/giniflow/stations/lab/labels/print", {
      samples: [{ id: first.id, copies: 1 }],
    });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error).toContain("reason");
    const reprint = await call("lab", "post", "/giniflow/stations/lab/labels/print", {
      samples: [{ id: first.id, copies: 1 }],
      reprintReason: "Label torn",
    });
    expect(reprint.status).toBe(200);
    const log = await query(
      `SELECT copies, is_reprint, reason FROM lab_label_prints WHERE sample_id = $1 ORDER BY id`,
      [first.id],
    );
    expect(log.rows).toEqual([
      { copies: 2, is_reprint: false, reason: null },
      { copies: 1, is_reprint: true, reason: "Label torn" },
    ]);
  });
});
