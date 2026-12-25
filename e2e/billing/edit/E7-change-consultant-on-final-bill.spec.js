import { test, expect } from "@playwright/test";
import { getPool, one, query } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { gotoReady } from "../../helpers/browser.mjs";
import { chooseOption, optionTexts } from "../../helpers/pickers.mjs";
import { closePdfViewer } from "../../helpers/pdfViewer.mjs";
import { CONSULTANTS } from "../../fixtures/data.mjs";
import { assertTestDatabase } from "../../setup/guard.mjs";
import { consultChoiceOf, keepsForChoice } from "../../../shared/directConsult.js";
import { LAB_ONLY_DOCTOR } from "../../../shared/labOnly.js";
import { desk, extraVisit, newTag, refused, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";

if (process.env.DATABASE_URL) assertTestDatabase(process.env.DATABASE_URL);
const bills = await import("../../../server/services/billing/bills.js");
const billEdit = await import("../../../server/services/billing/billEdit.js");
const { addBillLine, changeBillConsultant, removeBillLine, saveBillEdit } =
  await import("../../../server/services/billing/billConsultantVisit.js");
const { hospitalAdmin } = await import("../../../server/services/billing/billConsultant.js");
const { arrivalConsultationIn } = await import("../../../server/services/billing/visitLines.js");
const { inTransaction } = await import("../../../server/services/billing/transaction.js");
const { checkInWithJourney, defaultPlan, getJourney } =
  await import("../../../server/services/giniflow/journey.js");
const { getArrivals } = await import("../../../server/services/giniflow/receptionStation.js");
const { labOnlyPredicate } = await import("../../../server/services/giniflow/labOnlyVisits.js");
const { reassignConsultant } = await import("../../../server/services/giniflow/reassign.js");

const CHIEF = CONSULTANTS.banshali;
const OTHER = CONSULTANTS.rahul;
const db = getPool();
const tag = newTag();
const reason = "Wrong consultant picked at the desk";
let ids;
let lab;
let madeLab = null;
let before;

const planFor = async (doctor) =>
  (await defaultPlan("NEW_APPT", db))
    .filter((s) => s.included && keepsForChoice(s, "consultant"))
    .map((s) =>
      s.chainStatus === "with_doctor"
        ? { ...s, staffId: String(doctor.id), staffName: doctor.name }
        : s,
    );

async function arrivedFor(label, doctor) {
  const made = await extraVisit(ids, label, { healthray: false, doctorId: doctor.id });
  await query(`UPDATE appointments SET doctor_name = $2 WHERE id = $1`, [
    made.appointment,
    doctor.name,
  ]);
  await checkInWithJourney(
    made.visit,
    { visitTypeId: "NEW_APPT", steps: await planFor(doctor), actorId: desk.actorId },
    db,
  );
  return made;
}

async function finalBill(visit, doctor, { payLater = false } = {}) {
  const draft = await bills.openDraft(visit, desk, db);
  await bills.addLine(draft.id, { item_id: ids.brace }, desk, db);
  const ready = await bills.setConsultant(draft.id, { consultant_id: doctor.id }, desk, db);
  if (payLater)
    await bills.finaliseBill(draft.id, { version: ready.version, pay_later: true }, desk, db);
  else
    await bills.clearHealthrayAndFinalise(
      draft.id,
      { version: ready.version, paid: { mode: "cash" } },
      desk,
      db,
    );
  return bills.readBill(draft.id, db);
}

const start = async (bill) =>
  billEdit.startEdit(bill.id, { version: (await bills.readBill(bill.id, db)).version }, desk, db);

const feeDoctors = (bill) =>
  bill.lines.filter((l) => l.is_live && l.item_kind === "consultation").map((l) => l.doctor_id);

const arrivalConsultation = (visit) =>
  inTransaction((client) => arrivalConsultationIn(client, visit, desk), db);

const doctorOf = async (visit) =>
  (await one(`SELECT assigned_doctor_id AS id FROM giniflow_visits WHERE id = $1`, [visit])).id;

test.describe.serial("E7 change the consultant on a final bill", () => {
  test.beforeAll(async () => {
    ids = await setUp(tag);
    before = {
      chief: (await one(`SELECT is_chief FROM doctors WHERE id = $1`, [CHIEF.id])).is_chief,
      payLater: (await one(`SELECT allow_pay_later AS v FROM billing_settings`)).v,
    };
    await query(`UPDATE doctors SET is_chief = TRUE WHERE id = $1`, [CHIEF.id]);
    await query(`UPDATE billing_settings SET allow_pay_later = TRUE`);
    if (!(await hospitalAdmin(db)))
      madeLab = (
        await one(
          `INSERT INTO doctors (name, role, pin, is_active) VALUES ($1, 'consultant', 'x', TRUE)
           RETURNING id`,
          [LAB_ONLY_DOCTOR],
        )
      ).id;
    lab = await hospitalAdmin(db);
  });

  test.afterAll(async () => {
    await query(
      `UPDATE bills SET edit_started_at = NULL, edit_snapshot = NULL
        WHERE edit_started_at IS NOT NULL
          AND patient_id IN (SELECT id FROM patients WHERE name LIKE $1)`,
      [`P4 % ${tag}`],
    );
    await query(`UPDATE doctors SET is_chief = $2 WHERE id = $1`, [CHIEF.id, before.chief]);
    await query(`UPDATE billing_settings SET allow_pay_later = $1`, [before.payLater]);
    await tearDown(ids);
    if (madeLab) await query(`DELETE FROM doctors WHERE id = $1`, [madeLab]);
  });

  test("1. a closed final bill refuses a new consultant", async () => {
    const { visit } = await arrivedFor("Closed", OTHER);
    const bill = await finalBill(visit, OTHER);
    await refused(
      changeBillConsultant(bill.id, { consultant_id: CHIEF.id }, desk, db),
      409,
      /choose Edit bill/,
      "changing the consultant without editing",
    );
  });

  test("2. the visit moves only on saving, and discarding puts the bill back", async () => {
    const { visit } = await arrivedFor("Paid", OTHER);
    const bill = await finalBill(visit, OTHER);
    expect(bill.totals).toMatchObject({ payable: 230000, paid: 230000 });

    await start(bill);
    const changed = await changeBillConsultant(bill.id, { consultant_id: CHIEF.id }, desk, db);
    expect(changed).toMatchObject({ visit_moved: false, consultant: { id: CHIEF.id } });
    expect(feeDoctors(changed)).toEqual([CHIEF.id]);
    expect(changed.totals.payable).toBe(280000);
    expect(await doctorOf(visit)).toBe(OTHER.id);

    const back = await billEdit.discardEdit(bill.id, { version: changed.version }, desk, db);
    expect(back.consultant.id).toBe(OTHER.id);
    expect(feeDoctors(back)).toEqual([OTHER.id]);
    expect(back.totals.payable).toBe(230000);

    await start(bill);
    const again = await changeBillConsultant(bill.id, { consultant_id: CHIEF.id }, desk, db);
    const preview = await billEdit.previewEdit(bill.id, db);
    expect(preview.consultant).toMatchObject({ before: OTHER.name, after: CHIEF.name });
    expect(preview.due).toBe(50000);
    const saved = await saveBillEdit(bill.id, { version: again.version, reason }, desk, db);
    expect(saved).toMatchObject({
      bill_no: bill.bill_no,
      revision_no: 1,
      visit_moved: true,
      consultant: { id: CHIEF.id },
    });
    expect(await doctorOf(visit)).toBe(CHIEF.id);
  });

  test("3. a cheaper consultant on a paid bill says to refund first", async () => {
    const { visit } = await arrivedFor("Cheaper", CHIEF);
    const bill = await finalBill(visit, CHIEF);
    await start(bill);
    await refused(
      changeBillConsultant(bill.id, { consultant_id: OTHER.id }, desk, db),
      409,
      /already been collected.*refund the consultation first/,
      "dropping below the money taken",
    );
    expect(feeDoctors(await bills.readBill(bill.id, db))).toEqual([CHIEF.id]);
  });

  test("4. a patient already with the doctor keeps their place on the floor", async () => {
    const { visit } = await arrivedFor("Seen", OTHER);
    const bill = await finalBill(visit, OTHER);
    await query(`UPDATE giniflow_visits SET current_status = 'rx_pending' WHERE id = $1`, [visit]);
    await start(bill);
    const changed = await changeBillConsultant(bill.id, { consultant_id: CHIEF.id }, desk, db);
    const saved = await saveBillEdit(bill.id, { version: changed.version, reason }, desk, db);
    expect(saved).toMatchObject({ visit_moved: false, consultant: { id: CHIEF.id } });
    expect(await doctorOf(visit)).toBe(OTHER.id);
  });

  test("5. Lab (tests only) removes the fee and makes the visit lab only on saving", async () => {
    const { visit } = await arrivedFor("ToLab", OTHER);
    const bill = await finalBill(visit, OTHER, { payLater: true });
    await start(bill);
    const changed = await changeBillConsultant(bill.id, { consultant_id: lab.id }, desk, db);
    expect(feeDoctors(changed)).toEqual([]);
    const saved = await saveBillEdit(bill.id, { version: changed.version, reason }, desk, db);
    expect(saved).toMatchObject({ visit_lab_only: true, consultant: { id: lab.id } });
    const { yes } = await one(
      `SELECT ${labOnlyPredicate("v", "$2")} AS yes FROM giniflow_visits v WHERE v.id = $1`,
      [visit, LAB_ONLY_DOCTOR],
    );
    expect(yes).toBe(true);
  });

  test("6. a fee change waiting from a floor reassign is closed by the edit", async () => {
    const { visit } = await arrivedFor("Waiting", OTHER);
    const bill = await finalBill(visit, OTHER);
    await reassignConsultant(visit, CHIEF.id, desk, db);
    const status = async () =>
      (await one(`SELECT status FROM consultant_changes WHERE visit_id = $1`, [visit])).status;
    expect(await status()).toBe("pending");
    await start(bill);
    const changed = await changeBillConsultant(bill.id, { consultant_id: CHIEF.id }, desk, db);
    await saveBillEdit(bill.id, { version: changed.version, reason }, desk, db);
    expect(await status()).toBe("void");
  });

  const alsoBooked = (made, doctorName) =>
    query(
      `INSERT INTO appointments (patient_id, patient_name, file_no, appointment_date, visit_type,
                                 doctor_name, status)
       SELECT patient_id, patient_name, file_no, appointment_date, visit_type, $2, 'checkedin'
         FROM appointments WHERE id = $1`,
      [made.appointment, doctorName],
    );

  const consultantFor = async (visit) => (await bills.openDraft(visit, desk, db)).consultant.id;

  test("7. auto-selected: the Chief first, then another consultant, then Lab", async () => {
    const both = await arrivedFor("AutoBoth", OTHER);
    expect(await consultantFor(both.visit)).toBe(OTHER.id);
    await alsoBooked(both, CHIEF.name);
    expect(await consultantFor(both.visit)).toBe(CHIEF.id);
    await arrivalConsultation(both.visit);
    expect(feeDoctors(await bills.openDraft(both.visit, desk, db))).toEqual([CHIEF.id]);

    const labFirst = await extraVisit(ids, "AutoLab", { healthray: false, doctorId: null });
    await query(`UPDATE appointments SET doctor_id = $2, doctor_name = $3 WHERE id = $1`, [
      labFirst.appointment,
      lab.id,
      LAB_ONLY_DOCTOR,
    ]);
    expect(await consultantFor(labFirst.visit)).toBe(lab.id);
    await alsoBooked(labFirst, OTHER.name);
    expect(await consultantFor(labFirst.visit)).toBe(OTHER.id);
    await alsoBooked(labFirst, CHIEF.name);
    expect(await consultantFor(labFirst.visit)).toBe(CHIEF.id);
  });

  const journeyOf = async (visit) => {
    const { steps } = await getJourney(visit, db);
    const second = steps.find((s) => s.chainStatus === "with_doctor" && s.status !== "skipped");
    return { choice: consultChoiceOf(steps), second: second ? Number(second.staffId) : null };
  };

  const consultFor = (doctor) => ({
    item_id: doctor.id === CHIEF.id ? ids.consultDoctorNew : ids.consultNew,
    doctor_id: doctor.id,
  });

  test("9. adding a consultation as a service updates the consultant over an earlier pick", async () => {
    const { visit } = await arrivedFor("Service", OTHER);
    const draft = await bills.openDraft(visit, desk, db);
    await bills.setConsultant(draft.id, { consultant_id: lab.id }, desk, db);

    const added = await addBillLine(draft.id, consultFor(CONSULTANTS.beant), desk, db);
    expect(added).toMatchObject({ visit_moved: true, consultant: { id: CONSULTANTS.beant.id } });
    expect(await doctorOf(visit)).toBe(CONSULTANTS.beant.id);

    const line = added.lines.find((l) => l.is_live && l.item_kind === "consultation");
    const removed = await removeBillLine(draft.id, line.id, {}, desk, db);
    expect(feeDoctors(removed)).toEqual([]);
    expect(removed.consultant).toMatchObject({ id: CONSULTANTS.beant.id, chosen: false });
  });

  for (const [n, label, order] of [
    ["10", "the other consultant first", [OTHER, CHIEF]],
    ["11", "the Chief first", [CHIEF, OTHER]],
  ])
    test(`${n}. the Chief and another consultant make the visit Both (${label})`, async () => {
      const { visit } = await arrivedFor(`Both${n}`, order[0]);
      const draft = await bills.openDraft(visit, desk, db);
      await addBillLine(draft.id, consultFor(order[0]), desk, db);
      const bill = await addBillLine(draft.id, consultFor(order[1]), desk, db);
      expect(bill).toMatchObject({ visit_both: true, consultant: { id: CHIEF.id } });
      expect(feeDoctors(bill).sort()).toEqual([CHIEF.id, OTHER.id].sort());
      expect(await doctorOf(visit)).toBe(CHIEF.id);
      expect(await journeyOf(visit)).toEqual({ choice: "both", second: OTHER.id });
    });

  test("12. a test on the bill leaves the consultant alone", async () => {
    const { visit } = await arrivedFor("Plain", OTHER);
    const draft = await bills.openDraft(visit, desk, db);
    const bill = await addBillLine(draft.id, { item_id: ids.hba1c }, desk, db);
    expect(bill.consultant).toMatchObject({ id: OTHER.id, chosen: false });
  });

  test("13. on a final bill, Both waits for the edit to be saved", async () => {
    const { visit } = await arrivedFor("FinalBoth", OTHER);
    const bill = await finalBill(visit, OTHER);
    await start(bill);
    const added = await addBillLine(bill.id, consultFor(CHIEF), desk, db);
    expect(added.consultant.id).toBe(CHIEF.id);
    expect(await doctorOf(visit)).toBe(OTHER.id);
    const saved = await saveBillEdit(bill.id, { version: added.version, reason }, desk, db);
    expect(saved).toMatchObject({ visit_both: true, consultant: { id: CHIEF.id } });
    expect(feeDoctors(saved).sort()).toEqual([CHIEF.id, OTHER.id].sort());
    expect(
      (await query(`SELECT id FROM consultant_changes WHERE visit_id = $1`, [visit])).rows,
    ).toEqual([]);
    expect(await journeyOf(visit)).toEqual({ choice: "both", second: OTHER.id });
  });

  test("14. a second consultant on the bill before check-in is offered as Both", async () => {
    const made = await extraVisit(ids, "PreBoth", { healthray: false, doctorId: CHIEF.id });
    await query(`UPDATE appointments SET doctor_name = $2 WHERE id = $1`, [
      made.appointment,
      CHIEF.name,
    ]);
    const draft = await bills.openDraft(made.visit, desk, db);
    await addBillLine(draft.id, consultFor(CHIEF), desk, db);
    await addBillLine(draft.id, consultFor(OTHER), desk, db);
    const found = JSON.stringify(await getArrivals(ids.day, "", new Date(), db));
    const row = Object.values(JSON.parse(found))
      .filter(Array.isArray)
      .flat()
      .find((a) => a.visitId === made.visit);
    expect(row.otherDoctors).toEqual([OTHER.name]);
  });

  test("8. reception corrects the consultant from the patient header", async ({ page }) => {
    const { visit } = await arrivedFor("Screen", OTHER);
    const bill = await finalBill(visit, OTHER);
    await loginAs(page, "reception");
    await gotoReady(page, `/giniflow/station/billing?visit=${visit}&bill=${bill.id}`, () =>
      page.getByRole("region", { name: "Bill actions" }),
    );
    const header = page.getByRole("region", { name: "Patient", exact: true });
    await expect(header).toContainText(OTHER.name);
    await header.getByRole("button", { name: "Change consultant" }).click();
    const bar = page.getByRole("group", { name: "Editing a final bill" });
    await expect(bar).toBeVisible();
    const picker = header.getByRole("button", { name: /^Consultant/ });
    await expect(picker).toBeFocused();
    expect((await optionTexts(picker))[0]).toContain(OTHER.name);
    await picker.click();
    await expect(page.getByRole("option", { name: CHIEF.name })).toBeVisible();
    await expect(page.getByText(/^Priority/)).toHaveCount(0);
    await picker.click();
    await chooseOption(picker, CHIEF.name);
    await bar.getByRole("textbox").fill(reason);
    await expect(bar.getByRole("button", { name: "Save changes…" })).toBeDisabled();
    await header.getByRole("button", { name: "Change consultant" }).click();
    await expect(page.getByRole("table", { name: "Bill lines" })).toContainText(
      `Consultation Dr New ${tag}`,
    );
    await page.screenshot({ path: "e2e/.artifacts/e7-consultant.png" });
    await bar.getByRole("button", { name: "Save changes…" }).click();
    const popup = page.getByRole("dialog").or(page.getByRole("alertdialog"));
    await expect(popup).toContainText(`Consultant: ${OTHER.name} → ${CHIEF.name}`);
    await popup.getByRole("button", { name: "Save and print" }).click();
    await expect(bar).toBeHidden();
    await closePdfViewer(page);
    await expect(header).toContainText(CHIEF.name);
    expect(await doctorOf(visit)).toBe(CHIEF.id);
  });
});
