import {
  appFaultMessage,
  knownFailure,
  newErrorRef,
  writtenForStaff,
} from "../utils/errorHandler.js";

const DETAILS = [
  "uses",
  "active",
  "conflicts",
  "needs_sub_category",
  "suggestions",
  "line_no",
  "version",
  "bill_id",
  "bill_no",
  "service_item_id",
  "items",
  "rules",
  "problems",
  "code",
  "collected",
  "wanted_payable",
];

export function sendFailure(context, res, e) {
  if (Number.isInteger(e?.status) && e.status >= 400 && e.status < 500) {
    const details = Object.fromEntries(DETAILS.filter((k) => k in e).map((k) => [k, e[k]]));
    return res.status(e.status).json({ error: e.message, ...details });
  }
  if (writtenForStaff(e)) {
    console.error(`${context} failed:`, e.message, e.stack || "");
    return res.status(e.status).json({ error: e.message, explained: true, code: e.code });
  }
  const known = knownFailure(e);
  if (known) {
    console.error(`${context} failed:`, e?.message, e?.code || "");
    return res.status(known.status).json({ error: known.message, explained: true, code: e.code });
  }
  const ref = newErrorRef();
  console.error(`${context} failed [ref ${ref}]:`, e?.message, e?.code || "", e?.stack || "");
  return res.status(500).json({ error: appFaultMessage(ref), explained: true, ref });
}

export const billingRoute = (context, status, work) => async (req, res) => {
  try {
    res.status(status).json(await work(req, res));
  } catch (e) {
    sendFailure(context, res, e);
  }
};

const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const disposition = (fileName) => {
  const plain = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return plain === fileName
    ? `attachment; filename="${fileName}"`
    : `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
};

export const sendXlsx = (res, file, fileName) => {
  res.set({
    "Content-Type": XLSX_TYPE,
    "Content-Disposition": disposition(fileName),
    "Content-Length": file.length,
    "Cache-Control": "no-store",
  });
  res.send(file);
};
