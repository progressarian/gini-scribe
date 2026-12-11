import test from "node:test";
import assert from "node:assert/strict";
import { groupTestNames } from "../../shared/testGroups.js";
import { buildPrescriptionHtml } from "../../server/templates/prescriptionTemplate.js";

const same = (input, expected) => assert.deepEqual(groupTestNames(input), expected);

test("ABI, VPT and Fundus print together, wherever they were ordered", () => {
  same(["HbA1c", "Fundus", "FBS", "ABI", "VPT"], ["HbA1c", "ABI + VPT + Fundus", "FBS"]);
  same(["ABI,VPT,Fundus"], ["ABI + VPT + Fundus"]);
  same(["ABI VPT FUNDUS", "vpt"], ["ABI + VPT + Fundus"]);
  same(["ABI,VPT", "Fundus Photography"], ["ABI + VPT + Fundus"]);
  same(["VPT", "ABI"], ["ABI + VPT"]);
});

test("one package test alone prints as ordered", () => {
  same(["Fundus"], ["Fundus"]);
  same(["Fundus right eye", "ABI"], ["Fundus right eye", "ABI"]);
});

test("lipid tests print as Lipid Profile", () => {
  same(["HbA1c", "Total cholesterol", "LDL", "HDL", "TG"], ["HbA1c", "Lipid Profile"]);
  same(["LDL-C", "LIPID PROFILE", "Triglycerides"], ["Lipid Profile"]);
  same(["Lipids", "Lipid panel"], ["Lipid Profile"]);
});

test("one or two lipid tests are not turned into a full profile", () => {
  same(["LDL"], ["LDL"]);
  same(["LDL", "TG", "HbA1c"], ["LDL", "TG", "HbA1c"]);
  same(["LDL", "LDL cholesterol", "LDL-C"], ["LDL", "LDL cholesterol", "LDL-C"]);
});

test("other profiles hide their parts and keep the ordered name", () => {
  same(["TSH", "TFT (Thyroid Function Test) Total", "T3"], ["TFT (Thyroid Function Test) Total"]);
  same(["T3", "T4", "TSH"], ["Thyroid Function Test (T3, T4, TSH)"]);
  same(["LFT", "SGPT", "SGOT"], ["LFT"]);
  same(["Hb", "Complete Blood Count (CBC)"], ["Complete Blood Count (CBC)"]);
  same(["KFT", "Creatinine", "eGFR", "Sodium"], ["KFT", "Sodium"]);
});

test("tests that only look related are left alone", () => {
  same(["FT3", "FT4", "TSH"], ["FT3", "FT4", "TSH"]);
  same(["Creatinine", "eGFR", "UACR"], ["Creatinine", "eGFR", "UACR"]);
  same(["Microalbumin/Creatinine Ratio", "KFT"], ["Microalbumin/Creatinine Ratio", "KFT"]);
  same(["Thyroid Profile Free", "T3"], ["Thyroid Profile Free", "T3"]);
  same([], []);
  same(undefined, []);
});

const html = (names, urgency) =>
  buildPrescriptionHtml({
    patient: { name: "Test Patient", file_no: "P_1" },
    doctor: { name: "Dr. Test" },
    rxDate: "2026-12-11",
    appt_plan: {
      follow_up: { date: "2027-03-11" },
      investigations_to_order: names.map((name) => ({ name, urgency })),
    },
  });
const ORDER = ["HbA1c", "ABI", "Total cholesterol", "LDL", "VPT", "HDL", "TG", "Fundus"];

test("the printed next-visit line shows the groups", () => {
  const page = html(ORDER, "next_visit");
  assert.match(page, /FOLLOW UP[^<]* with HbA1c, ABI \+ VPT \+ Fundus, Lipid Profile<\/div>/);
  assert.doesNotMatch(page, /Total cholesterol/);
  assert.doesNotMatch(page, /Instructions:/);
});

test("the printed investigations list shows the groups", () => {
  const page = html(ORDER, "routine");
  const chips = [...page.matchAll(/rx-summary-test-chip">([^<]*)</g)].map((m) => m[1]);
  assert.deepEqual(chips, ["HbA1c", "ABI + VPT + Fundus", "Lipid Profile"]);
});
