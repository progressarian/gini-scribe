import { test, expect } from "@playwright/test";
import { getPool } from "../../helpers/db.mjs";
import { loginAs } from "../../helpers/auth.mjs";
import { desk, newTag, setUp, tearDown } from "../phase4/p4-bills-fixture.mjs";
const bills = await import("../../../server/services/billing/bills.js");
const db = getPool();
const S = "/tmp/claude-1000/s/961295886642/scratchpad/";
for (const n of [1, 2, 3, 4]) {
  test("shot " + n, async ({ page }) => {
    const ids = await setUp(newTag());
    const bad = [];
    page.on(
      "response",
      (r) => r.status() >= 400 && bad.push(r.status() + " " + r.url().slice(0, 140)),
    );
    page.on("pageerror", (e) => bad.push("JS " + e.message));
    try {
      const d = await bills.openDraft(ids.visit, desk, db);
      for (const l of d.lines) await bills.removeLine(d.id, l.id, {}, desk, db);
      await bills.addLine(d.id, { item_id: ids.brace }, desk, db);
      const r = await bills.addLine(d.id, { item_id: ids.dressing, quantity: 2 }, desk, db);
      await bills.clearHealthrayAndFinalise(
        d.id,
        { version: r.version, paid: { mode: "cash" } },
        desk,
        db,
      );
      const b = await bills.readBill(d.id, db);
      await loginAs(page, "reception");
      const a = page.getByRole("region", { name: "Bill actions" });
      const t = Date.now();
      await page.goto("/giniflow/station/billing?visit=" + ids.visit);
      try {
        await a.waitFor({ timeout: 25000 });
        console.log("READY", n, Date.now() - t, "ms", bad.join(" | "));
      } catch (e) {
        await page.screenshot({ path: S + "fail" + n + ".png" });
        console.log("STUCK", n, page.url(), bad.join(" | "));
        throw e;
      }
      await page.getByRole("button", { name: "Open bill " + b.bill_no }).click();
      await a.getByRole("button", { name: "Refund…" }).click();
      await expect(page.getByRole("dialog").getByLabel("Refund by")).toHaveText("Cash");
      await page.getByRole("dialog").getByLabel("Chosen lines").check();
      await page.getByRole("dialog").getByRole("checkbox").last().check();
      await page.getByLabel("What the patient gets back").waitFor();
      await page.screenshot({ path: S + "cash.png" });
    } finally {
      await tearDown(ids);
    }
  });
}
