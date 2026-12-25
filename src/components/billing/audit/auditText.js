export const percentOf = (discount, total) =>
  discount > 0 && total > 0 ? `${Number(((discount * 100) / total).toFixed(1))}%` : null;

export const MONEY_PARTS = [
  { key: "total", label: "Total amount", field: "basic" },
  { key: "discount", label: "Discount", field: "discount", percentOf: "basic" },
  { key: "payable", label: "Payable", field: "payable" },
  {
    key: "billed",
    label: "Billed in Scribe",
    field: "billed",
    count: "billed_bills",
    noun: "final bill",
    totalsOnly: true,
  },
  { key: "paid", label: "Net paid", field: "paid", lessRefunds: true },
  { key: "due", label: "Due", field: "due" },
  {
    key: "draft",
    label: "In draft (not billed)",
    field: "draft",
    count: "drafts",
    noun: "draft bill",
    totalsOnly: true,
  },
  { key: "refunded", label: "Refunded", field: "refunded" },
];

export const dash = (value) =>
  value === null || value === undefined || value === "" ? "—" : value;
export const ageSex = (p) => [p.age ? `${p.age}y` : null, p.sex].filter(Boolean).join(" / ");

export const billNoText = (bill) => bill.bill_no || "Draft";
