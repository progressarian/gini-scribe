import {
  BadgePercent,
  Ban,
  CircleX,
  Clock,
  HandCoins,
  IndianRupee,
  Inbox,
  Landmark,
  PiggyBank,
  Receipt,
  ReceiptText,
  Stethoscope,
  Tags,
  TicketPercent,
  Undo2,
  User,
  Wallet,
} from "lucide-react";

export const REPORT_ICONS = {
  revenue_items: ReceiptText,
  revenue_consultants: Stethoscope,
  revenue_categories: Tags,
  collections: Wallet,
  dues: Clock,
  discounts: BadgePercent,
  receivables: Landmark,
  coupons: TicketPercent,
  cancellations: Ban,
  requests: Inbox,
  deposits: PiggyBank,
};

export const REPORT_ICON = ReceiptText;

export const TILES = {
  invoiced: { icon: Receipt, tone: "collected", sub: "before credit notes" },
  credited: { icon: Undo2, tone: "results", sub: "on credit notes" },
  actual: { icon: IndianRupee, tone: "reported", sub: "billed less credited" },
  discount: { icon: BadgePercent, tone: "received", sub: "taken off bills" },
  patient: { icon: User, tone: "home", sub: "payable by patients" },
  claim: { icon: Landmark, tone: "collected", sub: "payable by schemes" },
  collected: { icon: Wallet, tone: "reported", sub: "paid on these bills" },
  received: { icon: HandCoins, tone: "collected", sub: "money taken" },
  paid_back: { icon: Undo2, tone: "results", sub: "refunds paid" },
  net: { icon: Wallet, tone: "reported", sub: "received less paid back" },
  payable: { icon: Receipt, tone: "collected", sub: "on bills with dues" },
  paid: { icon: Wallet, tone: "reported", sub: "already collected" },
  refunded: { icon: CircleX, tone: "received", sub: "given back" },
  outstanding: { icon: Clock, tone: "results", sub: "still to collect" },
};

export const NUMERIC = new Set([
  "money",
  "count",
  "quantity",
  "limit",
  "days",
  "percent",
  "duration",
]);
export const TOTALLED = new Set(["money", "count", "quantity"]);
export const NESTED_KEYS = new Set(["level", "period_start", "group_code", "subgroup_code"]);
export const HIDDEN_SECTIONS = new Set(["shifts"]);
