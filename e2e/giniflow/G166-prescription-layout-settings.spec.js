import { test, expect } from "@playwright/test";
import { one, query } from "../helpers/db.mjs";
import { apiAs, loginAs } from "../helpers/auth.mjs";
import { buildPatient } from "../helpers/builders.mjs";
import { DEFAULT_RX_SECTION_ORDER } from "../../shared/rxSections.js";

const { buildPrescriptionHtml } = await import("../../server/templates/prescriptionTemplate.js");
const { buildReferralLetterHtml } =
  await import("../../server/templates/referralLetterTemplate.js");
const { buildPrescriptionRenderHtml, resolvePrescriptionContent } =
  await import("../../server/services/prescriptionHtmlPdf.js");

const URL = "/api/admin/prescription-footer";
const LAYOUT = {
  serviceLines: ["E2E service line"],
  appLine: "E2E app line",
  storeLine: "",
  hospital: { name: "E2E Layout Hospital", address: "1 Layout Road", phone: "99999 00000" },
};
const MEDS_FIRST = ["medicines", ...DEFAULT_RX_SECTION_ORDER.filter((id) => id !== "medicines")];

const visit = (extra = {}) => ({
  patient: { name: "Layout Patient" },
  doctor: { name: "Dr Layout" },
  activeDx: [{ label: "Type 2 Diabetes" }],
  activeMeds: [{ id: 1, name: "Layout Tablet", dose: "1-0-1" }],
  ...extra,
});

const before = (html, first, second) => {
  const body = html.slice(html.indexOf('class="rx-body"'));
  expect(body).toContain(first);
  expect(body).toContain(second);
  return body.indexOf(first) < body.indexOf(second);
};

let api;
let patient;
let savedRows;

const CENTRE = "/api/admin/prescription-accreditation-logo";
const PIXEL =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect x="10" y="5" width="60" height="30" fill="#ff8800"/></svg>',
  ).toString("base64");

const addIssued = async (layoutReadAt, content = true) => {
  const data = visit({ patient: { name: "Layout Patient", id: patient.id } });
  const issuedContent = await resolvePrescriptionContent(data);
  const extracted = content ? { ...data, issuedContent, layoutReadAt } : data;
  const { id } = await one(
    `INSERT INTO documents (patient_id, doc_type, title, file_name, doc_date, source,
                            storage_path, extracted_data)
     VALUES ($1, 'prescription', 'Prescription', 'rx.pdf', CURRENT_DATE, 'visit',
             'patients/test/rx.pdf', $2::jsonb) RETURNING id`,
    [patient.id, JSON.stringify(extracted)],
  );
  return id;
};

test.describe.serial("G166 prescription layout settings reach every prescription", () => {
  test.beforeAll(async () => {
    savedRows = (
      await query(
        `SELECT key, value FROM app_kv WHERE key IN ('rx_footer', 'rx_logo', 'rx_accreditation_logo')`,
      )
    ).rows;
    api = await apiAs("admin");
    patient = await buildPatient();
  });

  test.afterAll(async () => {
    await api?.dispose();
    if (patient) {
      await query(`DELETE FROM documents WHERE patient_id = $1`, [patient.id]);
      await query(`DELETE FROM patients WHERE id = $1`, [patient.id]);
    }
    await query(
      `DELETE FROM app_kv WHERE key IN ('rx_footer', 'rx_logo', 'rx_accreditation_logo')`,
    );
    for (const row of savedRows || [])
      await query(`INSERT INTO app_kv (key, value) VALUES ($1, $2::jsonb)`, [
        row.key,
        JSON.stringify(row.value),
      ]);
  });

  test("1. the hospital name prints beside the logo", () => {
    const html = buildPrescriptionHtml(visit({ rx_footer: LAYOUT }));
    expect(html).toContain('class="rx-hosp-logo"');
    expect(html).toContain("E2E Layout Hospital");
  });

  test("1b. address, contact and registration print once, in the footer and not the header", () => {
    const header = {
      email: "care@e2e.test",
      website: "www.e2e.test",
      registration: "E2E <Reg> 42",
    };
    const html = buildPrescriptionHtml(visit({ rx_footer: { ...LAYOUT, header } }));
    const body = html.slice(html.indexOf("<body"));
    const top = body.slice(0, body.indexOf("</thead>"));
    const strip = body.slice(body.indexOf('class="rx-address"'));
    for (const text of [
      "1 Layout Road",
      "99999 00000",
      "care@e2e.test",
      "www.e2e.test",
      "E2E &lt;Reg&gt; 42",
    ]) {
      expect(body.split(text)).toHaveLength(2);
      expect(top).not.toContain(text);
      expect(strip).toContain(text);
    }
  });

  test("1c. header and footer take their own colour and keep readable text", () => {
    const html = buildPrescriptionHtml(
      visit({
        rx_footer: { ...LAYOUT, header: { color: "#FFF2CC" }, footer: { color: "#7B1E3A" } },
      }),
    );
    expect(html).toMatch(/class="rx-header" style="--band:#FFF2CC;--band-ink:rgba\(0,0,0,1\)/);
    for (const strip of ["rx-promo", "rx-address"])
      expect(html).toContain(
        `class="${strip}" style="--band:#7B1E3A;--band-ink:rgba(255,255,255,1)`,
      );
    const unsafe = buildPrescriptionHtml(
      visit({ rx_footer: { ...LAYOUT, header: { color: 'red"><script>' } } }),
    );
    expect(unsafe).toContain('class="rx-header" style="--band:#0E2240');
    expect(unsafe).not.toContain("<script>");
  });

  test("1d. a referral letter prints the unasked allergy warning in dark bold text", () => {
    const html = buildReferralLetterHtml({ patient: {}, doctor: {}, referral: {}, medicines: [] });
    expect(html).toContain("NOT ASKED");
    expect(html).toContain(".rl-unknown{color:var(--ink);font-weight:700}");
  });

  test("2. the saved order decides the printed order, admission advice stays on top", () => {
    expect(before(buildPrescriptionHtml(visit()), "Diagnosis", "Medicines")).toBe(true);
    const html = buildPrescriptionHtml(
      visit({ needsAdmission: true, rx_footer: { ...LAYOUT, sectionOrder: MEDS_FIRST } }),
    );
    expect(before(html, "Medicines", "Diagnosis")).toBe(true);
    expect(before(html, "ADMISSION ADVISED", "Medicines")).toBe(true);
  });

  test("2b. header and footer options change what prints; the doctor always prints", () => {
    const html = buildPrescriptionHtml(
      visit({
        doctor: { name: "Dr Layout", designation: "E2E Specialty", reg_no: "REG-1" },
        rx_footer: {
          ...LAYOUT,
          header: {
            showLogo: false,
            showAccreditation: false,
            showCredentials: false,
            tagline: "E2E <b>tagline</b>",
            email: "care@e2e.test",
            registration: "E2E Reg 42",
          },
          footer: {
            showNextVisit: false,
            showAppLogo: false,
            note: "E2E footer note",
          },
        },
      }),
    );
    const body = html.slice(html.indexOf("<body"));
    for (const text of ["E2E &lt;b&gt;tagline", "care@e2e.test", "E2E Reg 42", "E2E footer note"])
      expect(body).toContain(text);
    expect(body).not.toContain("<img");
    expect(body).not.toContain("E2E Specialty");
    expect(body).not.toContain("Next visit");
    expect(body).toContain("Reg. No. REG-1");
    expect(body.split("Dr Layout").length).toBeGreaterThan(2);
  });

  test("2c. the header can never lose both the logo and the name", () => {
    const html = buildPrescriptionHtml(
      visit({ rx_footer: { ...LAYOUT, header: { showLogo: false, showName: false } } }),
    );
    expect(html).toContain('<div class="rx-hosp-name">E2E Layout Hospital</div>');
  });

  test("3. saving is for admins, rejects unknown sections and is audited", async () => {
    const reception = await apiAs("reception");
    expect((await reception.put(URL, { data: LAYOUT })).status()).toBe(403);
    await reception.dispose();

    const bad = await api.put(URL, { data: { ...LAYOUT, sectionOrder: ["nope"] } });
    expect(bad.status()).toBe(400);

    const saved = await api.put(URL, { data: { ...LAYOUT, sectionOrder: MEDS_FIRST } });
    expect(saved.ok()).toBe(true);
    expect((await saved.json()).sectionOrder).toEqual(MEDS_FIRST);

    const kept = await (
      await api.put(URL, { data: { ...LAYOUT, hospital: { name: "", address: "", phone: "" } } })
    ).json();
    expect(kept.sectionOrder).toEqual(MEDS_FIRST);
    expect(kept.hospital).toEqual(LAYOUT.hospital);

    const badColor = { ...LAYOUT, header: { color: "navy" } };
    expect((await api.put(URL, { data: badColor })).status()).toBe(400);

    const header = { tagline: "E2E saved tagline", color: "#7B1E3A" };
    const styled = await (await api.put(URL, { data: { ...LAYOUT, header } })).json();
    expect(styled.header).toMatchObject({ ...header, showLogo: true });
    expect((await (await api.put(URL, { data: LAYOUT })).json()).header).toEqual(styled.header);

    const preview = await api.post("/api/admin/prescription-preview", {
      data: { ...LAYOUT, parameters: [{ key: "x", label: "E2E Parameter", unit: "u" }] },
    });
    expect((await preview.json()).html).toContain("E2E Parameter");

    const audit = await one(
      `SELECT details FROM audit_log WHERE action = 'update_prescription_layout'
        ORDER BY id DESC LIMIT 1`,
    );
    expect(audit.details.after.hospital.name).toBe("E2E Layout Hospital");
  });

  test("4. a new prescription renders with the saved layout", async () => {
    const html = await buildPrescriptionRenderHtml(visit());
    for (const text of ["E2E Layout Hospital", "1 Layout Road", "E2E service line"])
      expect(html).toContain(text);
    expect(before(html, "Medicines", "Diagnosis")).toBe(true);
  });

  test("5. an issued prescription keeps its content when reprinted", async () => {
    const issuedContent = await resolvePrescriptionContent(visit({ rxDate: "2026-01-05" }));
    const html = await buildPrescriptionRenderHtml(
      visit({
        rxDate: "2026-01-05",
        issuedContent: { ...issuedContent, diagnosisText: "As issued" },
      }),
    );
    expect(html).toContain("As issued");
    expect(html).toContain("5 January 2026");
    expect(html).toContain("E2E Layout Hospital");
  });

  test("6. a copy issued before the change is re-rendered, a later or older-format one is not", async () => {
    const outdated = await api.get(
      `/api/documents/${await addIssued("2020-01-01T00:00:00Z")}/stream`,
    );
    expect(outdated.status()).toBe(200);
    expect(outdated.headers()["cache-control"]).toBe("private, no-cache");
    expect((await outdated.body()).subarray(0, 5).toString()).toBe("%PDF-");

    const current = await api.get(
      `/api/documents/${await addIssued("2999-01-01T00:00:00Z")}/stream`,
    );
    expect(current.status()).toBe(400);
    const legacy = await api.get(`/api/documents/${await addIssued(null, false)}/stream`);
    expect(legacy.status()).toBe(400);
  });

  test("7. resetting the logo counts as a layout change", async () => {
    await query(`UPDATE app_kv SET updated_at = '2020-01-01' WHERE key = 'rx_footer'`);
    expect((await api.delete("/api/admin/prescription-logo")).ok()).toBe(true);
    expect((await (await api.get("/api/admin/prescription-logo")).json()).isDefault).toBe(true);
    const id = await addIssued("2021-01-01T00:00:00Z");
    expect((await api.get(`/api/documents/${id}/stream`)).status()).toBe(200);
  });

  test("8. the middle logo can be replaced and reset by an admin", async () => {
    const reception = await apiAs("reception");
    expect((await reception.put(CENTRE, { data: { dataUri: PIXEL } })).status()).toBe(403);
    await reception.dispose();
    expect((await api.put(CENTRE, { data: { dataUri: "nope" } })).status()).toBe(400);

    const builtIn = await (await api.get(CENTRE)).json();
    expect(builtIn.isDefault).toBe(true);
    const saved = await (await api.put(CENTRE, { data: { dataUri: PIXEL } })).json();
    expect(saved).toMatchObject({ isDefault: false, width: 60, height: 30 });

    const middle = (html) => html.match(/class="rx-logo"><img src="([^"]+)"/)[1];
    expect(middle(await buildPrescriptionRenderHtml(visit()))).toBe(saved.dataUri);
    const preview = await api.post("/api/admin/prescription-preview", { data: LAYOUT });
    expect(middle((await preview.json()).html)).toBe(saved.dataUri);
    expect((await (await api.get("/api/admin/prescription-logo")).json()).dataUri).not.toBe(
      saved.dataUri,
    );

    expect((await api.delete(CENTRE)).ok()).toBe(true);
    expect(middle(await buildPrescriptionRenderHtml(visit()))).toBe(builtIn.dataUri);
  });

  test("9. an admin picks header and footer colours, sees them in the preview and saves", async ({
    page,
  }) => {
    expect((await api.put(URL, { data: LAYOUT })).ok()).toBe(true);
    await loginAs(page, "admin");
    await page.goto("/settings/prescription");
    const sheet = page.frameLocator("iframe.rxf__sheet");
    await page.getByLabel("Pick the header background colour").fill("#1b5e20");
    await page.getByLabel("Footer background colour", { exact: true }).fill("#FFF2CC");
    await expect(sheet.locator(".rx-header")).toHaveCSS("background-color", "rgb(27, 94, 32)");
    await expect(sheet.locator(".rx-address")).toHaveCSS("background-color", "rgb(255, 242, 204)");
    await expect(page.getByText("This colour prints with dark text.")).toHaveCount(1);

    const footer = page.getByRole("region", { name: "Footer", exact: true });
    for (const [label, text] of [
      ["Phone", "88888 11111"],
      ["Email", "desk@e2e.test"],
      ["Website", "www.desk.test"],
      ["Registration line", "E2E Reg 77"],
    ]) {
      await footer.getByLabel(label, { exact: true }).fill(text);
      await expect(sheet.locator(".rx-address")).toContainText(text);
    }

    const code = page.getByLabel("Header background colour", { exact: true });
    await code.fill("#12");
    await expect(page.getByText("An incomplete code is not used.")).toBeVisible();
    await code.blur();
    await expect(code).toHaveValue("#1B5E20");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("All changes saved.")).toBeVisible();
    const saved = await (await api.get(URL)).json();
    expect([saved.header.color, saved.footer.color]).toEqual(["#1B5E20", "#FFF2CC"]);
    expect(saved.hospital.phone).toBe("88888 11111");
    expect(saved.header).toMatchObject({ email: "desk@e2e.test", registration: "E2E Reg 77" });
    await footer.getByLabel("Registration line").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "/tmp/claude-1000/s/268393159596/scratchpad/colours.png" });
  });
});
