import ExcelJS from "exceljs";
import pool from "../../config/db.js";
import {
  DEPOSIT_MODE,
  DEPOSITS_HINT,
  DEPOSITS_LABEL,
  NEFT_LABEL,
  DUE_HINT,
  DUE_LABEL,
  PAY_LATER_CREDIT_HINT,
  PAY_LATER_CREDIT_LABEL,
  PAY_LATER_RECEIVED_HINT,
  PAY_LATER_RECEIVED_LABEL,
  upiAppText,
} from "../../../shared/billingVocab.js";
import { modeText } from "./billPdf.js";
import { indiaToday } from "./categoryResolver.js";
import { addTable, MONEY_FORMAT } from "./dashboardExport.js";
import { shiftCollections } from "./shiftCollections.js";
import { httpError } from "./transaction.js";
import { formatDate } from "../../../shared/dateFormat.js";

export const COLLECTIONS_EXPORT_MAX = 5000;

const KIND_LABEL = {
  cash: "Cash",
  card: "Card",
  upi: "UPI",
  neft: NEFT_LABEL,
  due: DUE_LABEL,
  pay_later: "Pay later",
  refund: "Refunds",
  deposit: DEPOSITS_LABEL,
  pharmacy: "Pharmacy bills",
  voided: "Voided receipts",
};
const MODE_COLUMNS = ["cash", "card", "upi", "neft"];
const MODE_HEADERS = MODE_COLUMNS.map((mode) => KIND_LABEL[mode]);
const PAY_LATER_HEADERS = [
  `${PAY_LATER_RECEIVED_LABEL} (in Net)`,
  `${PAY_LATER_CREDIT_LABEL} (not collected)`,
  `${DUE_LABEL} (bill not finalised)`,
];
const DEPOSIT_HEADERS = ["Deposits taken (in Net)", "Kept as deposit (not paid out)"];
const NOT_RECORDED = "Not recorded";
const NO_PATIENT = "Patient not recorded";
const COUNTED_EARLIER = "Counted on an earlier day";
const DISCOUNT_NOTE =
  "Discount on the bills paid that day, already taken off what the patient paid. A bill paid over several days is counted once, on its first day in this file. Cancelled bills and credit notes are left out.";

const TIME = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  hour: "numeric",
  minute: "2-digit",
});

const rupees = (paise) => paise / 100;
const moneyText = (paise) =>
  `₹${rupees(paise).toLocaleString("en-IN", { minimumFractionDigits: 2 })}`;

function addSheet(workbook, name, columns, rows, { totals = false } = {}) {
  const ws = workbook.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map(({ width }) => ({ width }));
  addTable(
    ws,
    null,
    columns.map(({ header }) => header),
    rows,
    columns.map(({ money }) => (money ? MONEY_FORMAT : null)),
  );
  if (totals && rows.length) ws.getRow(rows.length + 1).font = { bold: true };
}

const text = (header, width = 16) => ({ header, width });
const money = (header, width = 14) => ({ header, width, money: true });

const moneyCells = (row) => [
  ...MODE_COLUMNS.map((mode) => rupees(row[mode])),
  rupees(-row.refunded),
  rupees(row.net),
  rupees(row.pay_later_received),
  rupees(row.pay_later_credit),
  rupees(row.due),
  rupees(row.from_deposit),
  rupees(row.deposits_taken),
  rupees(row.kept_as_deposit),
];

const billNames = (row) => [
  ...row.bills.map((bill) => bill.bill_no ?? "Draft"),
  ...(row.receipts.some((receipt) => !receipt.bill_id) ? ["Deposit"] : []),
];

const paidHere = (row, bill) =>
  row.receipts.some(
    (receipt) => receipt.bill_id === bill.id && receipt.direction === "in" && !receipt.voided,
  );

const discountedBills = (row) =>
  row.bills.filter(
    (bill) =>
      bill.discount > 0 && !bill.credit_note && bill.status !== "cancelled" && paidHere(row, bill),
  );

function discountNames(bills) {
  const amounts = new Map();
  for (const { name, amount } of bills.flatMap((bill) => bill.discounts)) {
    amounts.set(name, (amounts.get(name) ?? 0) + amount);
  }
  if (amounts.size < 2) return [...amounts.keys()].join("");
  return [...amounts].map(([name, amount]) => `${name} (${moneyText(amount)})`).join(", ");
}

function discountsByRow(rows) {
  const counted = new Set();
  const byRow = new Map();
  for (const row of [...rows].sort((a, b) => a.day.localeCompare(b.day))) {
    const bills = discountedBills(row);
    const fresh = bills.filter((bill) => !counted.has(bill.id));
    fresh.forEach((bill) => counted.add(bill.id));
    byRow.set(row.key, {
      names: bills.length && !fresh.length ? COUNTED_EARLIER : discountNames(fresh),
      amount: fresh.reduce((sum, bill) => sum + bill.discount, 0),
    });
  }
  return byRow;
}

function addPatients(workbook, { rows, totals }) {
  const discounts = discountsByRow(rows);
  const discountTotal = [...discounts.values()].reduce((sum, { amount }) => sum + amount, 0);
  addSheet(
    workbook,
    "Patients",
    [
      text("Date", 12),
      text("Patient", 28),
      text("UHID", 14),
      text("Bills", 30),
      text("Discount code / name", 34),
      money("Discount"),
      ...MODE_HEADERS.map((header) => money(header)),
      money("Refund"),
      money("Net"),
      ...PAY_LATER_HEADERS.map((header) => money(header, 24)),
      money("From deposit (not new money)", 28),
      ...DEPOSIT_HEADERS.map((header) => money(header, 28)),
      text("Taken by", 24),
    ],
    [
      ...rows.map((row) => [
        formatDate(row.day),
        row.name ?? NO_PATIENT,
        row.file_no ?? "",
        billNames(row).join(", "),
        discounts.get(row.key).names,
        rupees(discounts.get(row.key).amount),
        ...moneyCells(row),
        row.taken_by.join(", "),
      ]),
      ["Total", "", "", "", "", rupees(discountTotal), ...moneyCells(totals), ""],
    ],
    { totals: true },
  );
}

function receiptMethod(receipt) {
  if (receipt.direction === "out") {
    return receipt.mode === DEPOSIT_MODE ? "Kept as deposit" : `${modeText(receipt.mode)} refund`;
  }
  return receipt.mode === DEPOSIT_MODE ? "From deposit" : modeText(receipt.mode);
}

function receiptStatus(receipt) {
  if (!receipt.voided) return "";
  return receipt.voided_by ? `Voided by ${receipt.voided_by}` : "Voided";
}

function addReceipts(workbook, { rows }) {
  addSheet(
    workbook,
    "Receipts",
    [
      text("Date", 12),
      text("Time", 12),
      text("Patient", 28),
      text("UHID", 14),
      text("Receipt", 26),
      text("Bill", 20),
      text("Counter", 12),
      text("Method", 18),
      text("UPI app", 18),
      text("Reference", 20),
      money("Amount"),
      text("Taken by", 22),
      text("Status", 22),
    ],
    rows.flatMap((row) =>
      row.receipts.map((receipt) => [
        formatDate(row.day),
        TIME.format(new Date(receipt.at)),
        row.name ?? NO_PATIENT,
        row.file_no ?? "",
        receipt.receipt_no ?? "",
        receipt.bill_id ? (receipt.bill_no ?? "Draft") : "Deposit",
        receipt.source === "pharmacy" ? "Pharmacy" : "Hospital",
        receiptMethod(receipt),
        upiAppText(receipt.upi_app) ?? "",
        receipt.reference ?? "",
        rupees(receipt.direction === "out" ? -receipt.amount : receipt.amount),
        receipt.taken_by ?? NOT_RECORDED,
        receiptStatus(receipt),
      ]),
    ),
  );
}

function addPeople(workbook, people, total) {
  const cells = (row) => [
    row.patients,
    ...MODE_COLUMNS.map((mode) => rupees(row.taken[mode])),
    rupees(-row.refunded),
    rupees(row.net),
    rupees(row.pay_later_received),
    rupees(row.pay_later_credit),
    rupees(row.due),
    rupees(row.deposits_used),
    rupees(row.deposits_taken),
    rupees(row.kept_as_deposit),
  ];
  addSheet(
    workbook,
    "By receptionist",
    [
      text("Receptionist", 28),
      text("Patients", 12),
      ...MODE_HEADERS.map((header) => money(header)),
      money("Refund"),
      money("Net"),
      ...PAY_LATER_HEADERS.map((header) => money(header, 24)),
      money("From deposit (not new money)", 28),
      ...DEPOSIT_HEADERS.map((header) => money(header, 28)),
    ],
    [...people.map((person) => [person.name, ...cells(person)]), ["Total", ...cells(total)]],
    { totals: true },
  );
}

function staffShown(data) {
  if (!data.sees_all) return "Your own collections";
  if (!data.filters.staff) return "All receptionists";
  const id = Number(data.filters.staff);
  return data.staff_choices.find((person) => person.id === id)?.name ?? `Staff ${id}`;
}

function addAbout(workbook, data) {
  const { filters, patients } = data;
  const ws = workbook.addWorksheet("About this file");
  ws.columns = [{ width: 24 }, { width: 60 }];
  const facts = [
    ["From", formatDate(filters.from)],
    ["To", formatDate(filters.to)],
    ["Receptionist", staffShown(data)],
    ["Method", filters.kind ? KIND_LABEL[filters.kind] : "All methods"],
    ["Search", filters.q || "None"],
    ["Patient rows", patients.total],
    ["Discount", DISCOUNT_NOTE],
    [PAY_LATER_RECEIVED_LABEL, PAY_LATER_RECEIVED_HINT],
    [PAY_LATER_CREDIT_LABEL, PAY_LATER_CREDIT_HINT],
    [DUE_LABEL, DUE_HINT],
    [DEPOSITS_LABEL, DEPOSITS_HINT],
  ];
  for (const fact of facts) ws.addRow(fact).getCell(1).font = { bold: true };
  ws.getColumn(2).alignment = { wrapText: true, vertical: "top", horizontal: "left" };
}

export async function collectionsWorkbook(
  input = {},
  ctx,
  db = pool,
  { today = indiaToday(), limit = COLLECTIONS_EXPORT_MAX } = {},
) {
  const data = await shiftCollections({ ...input, page: 1 }, ctx, db, { today, pageSize: limit });
  if (data.patients.total > limit) {
    throw httpError(
      400,
      `There are ${data.patients.total} patient rows, and one file can hold ${limit}. Choose fewer days.`,
    );
  }
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Gini Scribe";
  addPatients(workbook, data.patients);
  addReceipts(workbook, data.patients);
  if (data.by_staff.length && !data.filters.q && !data.filters.kind) {
    addPeople(workbook, data.by_staff, data.total);
  }
  addAbout(workbook, data);
  return {
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
    fileName: `collections-${data.filters.from}-to-${data.filters.to}.xlsx`,
    count: data.patients.rows.length,
    filters: data.filters,
  };
}
