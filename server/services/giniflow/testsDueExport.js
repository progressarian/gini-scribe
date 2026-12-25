import ExcelJS from "exceljs";
import pool from "../../config/db.js";
import { STATUS_LABEL } from "../../../shared/giniflowStatus.js";
import { TESTS_DUE } from "../../../shared/testsDue.js";
import { getDayTestsDue } from "./testsDue.js";
import { doctorLabel } from "../../../shared/labOnly.js";

const asDate = (ymd) => new Date(`${ymd}T00:00:00Z`);
const DATE_STYLE = { numFmt: "dd-mmm-yyyy", alignment: { horizontal: "left" } };

export async function exportDayTestsDue(day, db = pool) {
  const { date, patients } = await getDayTestsDue(day, db);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("Tests due");
  sheet.columns = [
    { header: "Visit date", key: "date", width: 14, style: DATE_STYLE },
    { header: "Time", key: "slot", width: 9 },
    { header: "Patient", key: "name", width: 30 },
    { header: "File no", key: "fileNo", width: 14 },
    { header: "Phone", key: "phone", width: 16 },
    { header: "Doctor", key: "doctor", width: 26 },
    { header: "Status", key: "status", width: 26 },
    { header: "Tests due", key: "tests", width: 26 },
    ...TESTS_DUE.map((test) => ({
      header: `${test.label} last done`,
      key: test.key,
      width: 18,
      style: DATE_STYLE,
    })),
  ];
  for (const patient of patients) {
    sheet.addRow({
      date: asDate(date),
      slot: patient.slot,
      name: patient.name,
      fileNo: patient.fileNo,
      phone: patient.phone,
      doctor: doctorLabel(patient.doctor),
      status: STATUS_LABEL[patient.status] || patient.status,
      tests: patient.due.map((test) => test.label).join(", "),
      ...Object.fromEntries(patient.due.map((test) => [test.key, asDate(test.lastDone)])),
    });
  }
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: "frozen", ySplit: 1 }];
  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columnCount },
  };
  return { buffer: await book.xlsx.writeBuffer(), fileName: `tests-due-${date}.xlsx` };
}
