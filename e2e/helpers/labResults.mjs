import { expect } from "@playwright/test";
import { apiAs } from "./auth.mjs";

export async function approveTyped(orderId, rows, role = "lab_admin") {
  const api = await apiAs(role);
  const path = `/api/giniflow/lab/${orderId}/results`;
  const data = await (await api.get(path)).json();
  const response = await api.post(`${path}/approve`, {
    data: {
      rows,
      machineIds: data.lab.machine.map((result) => result.id),
      draftVersion: data.lab.draftVersion,
      fingerprint: data.report.fingerprint,
    },
  });
  const text = await response.text();
  expect(response.status(), text).toBe(200);
  await api.dispose();
  return JSON.parse(text);
}

export async function approveOnScreen(page) {
  await page.getByRole("button", { name: /^Approve all \d+ values?$/ }).click();
  const check = page.getByRole("dialog").filter({ hasText: "Approve these results?" });
  await check.getByRole("button", { name: /^Approve \d+ values?$/ }).click();
  await expect(check).toHaveCount(0);
}
