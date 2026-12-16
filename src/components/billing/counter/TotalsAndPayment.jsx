import { useId, useState } from "react";
import { CreditCard, Plus, X } from "lucide-react";
import ConfirmModal from "../../ui/ConfirmModal";
import {
  useBillPayments,
  useClearInHealthray,
  useCurrentShift,
  useDeposit,
  useDeskSettings,
  useRereadBill,
  useTakePayments,
} from "../../../queries/hooks/useBilling";
import { DEFAULT_UPI_APP, DEPOSIT_MODE, HEALTHRAY_MODE } from "../../../../shared/billingVocab.js";
import { errorOf, fromPaise, moneyTyped } from "../format";
import {
  HEALTHRAY_LABEL,
  needsUpiApp,
  PAY_LATER_LABEL,
  PAY_LATER_MODE,
  TAKE_MODE_LABEL,
  takenModeText,
} from "./lineText";
import { balanceOf, finaliseBlockers, payLaterAllowed } from "./finaliseChecks";
import { emptyPaymentRow } from "./counterForm";
import { shiftReminder } from "./shiftReminder";
import PaymentsReceived from "./PaymentsReceived";
import { announcePaid } from "./paidSignal";
import { useMakeFinal } from "./useMakeFinal";
import { SavedOpenShiftForm } from "./OpenShiftForm";
import PdfViewer from "./PdfViewer";
import PaidModeFields, { paidModeBody, paidModeProblem } from "./PaidModeFields";
import { useEarlierShiftCheck } from "./useEarlierShiftCheck";
import { longDay } from "./CounterDate";

const IST_DAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" });
const istToday = () => IST_DAY.format(new Date());

const paiseOf = (typed) => Math.round(Number(typed || 0) * 100);

const NO_REFERENCE = ["cash", DEPOSIT_MODE, PAY_LATER_MODE];

const toRupees = (paise) => (Math.max(0, paise) / 100).toFixed(2).replace(/\.00$/, "");

const NO_PAID_MODE = { mode: "", upiApp: "", reference: "" };

const REFERENCE_HINT = {
  card: "e.g. last 4 digits or slip no.",
  upi: "e.g. UPI transaction ID",
};

const hrPart = (amount = "") => ({ ...NO_PAID_MODE, amount });

const hrPartProblem = (parts, balance) => {
  if (parts.length === 1) return paidModeProblem(parts[0]);
  for (const [index, part] of parts.entries()) {
    if (paiseOf(part.amount) <= 0) return `Enter the amount for part ${index + 1}.`;
    const problem = paidModeProblem(part);
    if (problem) return `Part ${index + 1}: ${problem}`;
  }
  const entered = parts.reduce((sum, part) => sum + paiseOf(part.amount), 0);
  return entered === balance
    ? null
    : `The parts add up to ${fromPaise(entered)} — they must add up to ${fromPaise(balance)}.`;
};

const hrPaidText = (parts) =>
  parts.length === 1
    ? `by ${takenModeText(parts[0].mode, parts[0].upiApp)}`
    : `— ${parts
        .map(
          (part) => `${fromPaise(paiseOf(part.amount))} ${takenModeText(part.mode, part.upiApp)}`,
        )
        .join(" + ")}`;

const healthrayPaidOf = (payments) =>
  (payments || [])
    .filter((payment) => payment.direction === "in" && payment.mode === HEALTHRAY_MODE)
    .reduce((sum, payment) => sum + payment.amount, 0);

export default function TotalsAndPayment({
  bill,
  patient,
  onBill,
  schemes,
  payLater,
  onPayLater,
  needsCategory,
  opening = false,
  onPricesChanged,
  stillOnFloor = false,
  form,
  afterSummary = null,
  onFinal,
}) {
  const { data: settings } = useDeskSettings();
  const { data: shift } = useCurrentShift();
  const { data: billPayments } = useBillPayments(bill.id);
  const { data: deposit } = useDeposit(bill.patient_id);
  const depositAvailable = deposit?.available ?? 0;
  const take = useTakePayments();
  const clear = useClearInHealthray();
  const shiftCheck = useEarlierShiftCheck();
  const reread = useRereadBill();
  const final = useMakeFinal({ onBill, onPricesChanged, form, onFinal });
  const [confirming, setConfirming] = useState(false);
  const [clearError, setClearError] = useState(null);
  const [hrParts, setHrParts] = useState([hrPart()]);
  const rows = form.value.rows;
  const setRows = (next) => form.set("rows", next);
  const modeId = useId();
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [capped, setCapped] = useState(null);

  const balance = balanceOf(bill);
  const hrProblem = hrPartProblem(hrParts, balance);
  const hrEntered = hrParts.reduce((sum, part) => sum + paiseOf(part.amount), 0);
  const changeHrPart = (index, next) =>
    setHrParts(hrParts.map((part, at) => (at === index ? next : part)));
  const isLaterRow = (row) => row.mode === PAY_LATER_MODE;
  const entered = rows.reduce((sum, row) => (isLaterRow(row) ? sum : sum + paiseOf(row.amount)), 0);
  const deferred = rows.reduce(
    (sum, row) => (isLaterRow(row) ? sum + paiseOf(row.amount) : sum),
    0,
  );
  const hasLaterRow = rows.some(isLaterRow);
  const allotted = entered + deferred;
  const remaining = balance - allotted;
  const allowsLater = payLaterAllowed(bill, schemes, settings);
  const laterOffered = allowsLater && bill.status === "draft";
  const laterChosen = laterOffered && (payLater || hasLaterRow);
  const laterShort = hasLaterRow && allotted !== balance;
  const laterAmount = hasLaterRow ? deferred : laterChosen ? Math.max(0, balance - entered) : 0;
  const leftAfter = laterChosen && !hasLaterRow ? 0 : Math.max(0, remaining);
  const finishes =
    bill.status === "draft" &&
    !finaliseBlockers(bill, { schemes, needsCategory }).length &&
    !laterShort &&
    (laterChosen || (entered > 0 && entered === balance));
  const busy = take.isPending || final.isPending;
  const missingMode = rows.some((row) => paiseOf(row.amount) > 0 && !row.mode);
  const depositLeftFor = (index) =>
    depositAvailable -
    rows.reduce(
      (sum, row, at) =>
        at === index || row.mode !== DEPOSIT_MODE ? sum : sum + paiseOf(row.amount),
      0,
    );
  const depositOver = rows.some(
    (row, index) => row.mode === DEPOSIT_MODE && paiseOf(row.amount) > depositLeftFor(index),
  );

  const shiftClosed = shift !== undefined && !shift?.is_open;
  const typedRows = rows.filter((row) => paiseOf(row.amount) > 0);
  const cashWithoutShift = shiftClosed && typedRows.some((row) => row.mode === "cash");
  const laterShortText =
    hasLaterRow && allotted < balance
      ? `The payments and pay later add up to ${fromPaise(allotted)} — they must add up to ${fromPaise(balance)}.`
      : null;
  const blockedBy = [
    opening && "The bill is still loading.",
    entered <= 0 && !finishes && !hasLaterRow && "Enter the amount received.",
    allotted > balance && `That is ${fromPaise(allotted - balance)} more than is due.`,
    hasLaterRow &&
      !laterOffered &&
      "Pay later isn't allowed on this bill — take the payment or remove the pay later row.",
    laterShortText,
    hasLaterRow && deferred <= 0 && "Enter the amount left to pay later.",
    missingMode && "Choose how the patient paid — cash, card or UPI.",
    shiftClosed &&
      typedRows.some((row) => row.mode === "cash" || !row.mode) &&
      "Cash needs an open shift — open one above.",
    depositOver && `The deposit holds ${fromPaise(depositAvailable)} — lower the deposit payment.`,
  ].filter(Boolean);

  const change = (index, patch) =>
    setRows(rows.map((row, at) => (at === index ? { ...row, ...patch } : row)));

  const dueFor = (index) =>
    balance - rows.reduce((sum, row, at) => (at === index ? sum : sum + paiseOf(row.amount)), 0);

  const mostFor = (index, mode = rows[index].mode) =>
    Math.max(
      0,
      mode === DEPOSIT_MODE ? Math.min(dueFor(index), depositLeftFor(index)) : dueFor(index),
    );

  const setAmount = (index, typed) => {
    const amount = moneyTyped(typed);
    const most = mostFor(index);
    if (paiseOf(amount) > most) {
      change(index, { amount: toRupees(most) });
      setCapped({ index, most, deposit: rows[index].mode === DEPOSIT_MODE });
      return;
    }
    change(index, { amount });
    setCapped(null);
  };

  const setMode = (index, mode) => {
    const most = mostFor(index, mode);
    if (mode === PAY_LATER_MODE) {
      change(index, {
        mode,
        reference: "",
        upiApp: "",
        amount: rows[index].amount || (most ? toRupees(most) : ""),
      });
      setCapped(null);
      return;
    }
    const typed = rows[index].amount;
    if (mode === DEPOSIT_MODE && (!typed || paiseOf(typed) > most)) {
      change(index, { mode, reference: "", amount: most ? toRupees(most) : "" });
      setCapped(paiseOf(typed) > most ? { index, most, deposit: true } : null);
      return;
    }
    change(index, { mode, upiApp: needsUpiApp(mode) ? DEFAULT_UPI_APP : "" });
  };

  const laterText = (made) =>
    laterAmount > 0 ? ` ${fromPaise(laterAmount)} left to pay later on bill ${made.bill_no}.` : "";

  const finishWithoutPayment = async () => {
    const made = await final.makeFinal(bill, { payLater: laterChosen });
    if (made) setNote(`Bill ${made.bill_no} made final.${laterText(made)}`);
  };

  const pay = async () => {
    setError(null);
    setNote(null);
    try {
      if (entered <= 0) {
        await finishWithoutPayment();
        return;
      }
      const payments = rows
        .filter((row) => !isLaterRow(row) && paiseOf(row.amount) > 0)
        .map((row) => ({
          mode: row.mode,
          amount: row.amount.trim(),
          ...(row.reference.trim() ? { reference: row.reference.trim() } : {}),
          ...(needsUpiApp(row.mode) ? { upi_app: DEFAULT_UPI_APP } : {}),
        }));
      if (finishes) {
        const made = await final.makeFinal(bill, { payLater: laterChosen, payments });
        if (made) {
          setCapped(null);
          announcePaid(bill.id);
          setNote(`Payment taken. Bill ${made.bill_no} made final.${laterText(made)}`);
        }
        return;
      }
      const paidBill = await take.mutateAsync({
        billId: bill.id,
        visitId: bill.visit_id,
        version: bill.version,
        payments,
      });
      setCapped(null);
      onBill(paidBill);
      form.drop("rows", "payLater");
      setNote("Payment taken.");
      announcePaid(bill.id);
    } catch (e) {
      if (e?.paymentTaken) {
        form.drop("rows", "payLater");
        setError(
          "The payment was taken, but this bill could not be read back — press Save draft to see it.",
        );
        return;
      }
      const version = e?.response?.data?.version;
      setError(
        errorOf(e, "That payment could not be taken") +
          (version ? ` (it is now version ${version})` : ""),
      );
      if (version) {
        try {
          onBill(await reread.mutateAsync({ billId: bill.id }));
        } catch {
          setError("This bill changed and could not be read again — open it again");
        }
      }
    }
  };

  const clearInHealthray = async () => {
    setClearError(null);
    setError(null);
    setNote(null);
    try {
      const cleared = await clear.mutateAsync({
        billId: bill.id,
        visitId: bill.visit_id,
        version: bill.version,
        ...(hrParts.length === 1
          ? paidModeBody(hrParts[0])
          : {
              splits: hrParts.map((part) => ({
                ...paidModeBody(part),
                amount: part.amount.trim(),
              })),
            }),
      });
      onBill(cleared);
      form.drop("rows", "payLater");
      setCapped(null);
      setConfirming(false);
      const paidBy = hrPaidText(hrParts);
      setNote(
        cleared.status === "final" && bill.status === "draft"
          ? `Marked ${fromPaise(balance)} as paid in HealthRay ${paidBy}. Bill ${cleared.bill_no} made final.`
          : `Marked ${fromPaise(balance)} as paid in HealthRay ${paidBy}.`,
      );
      announcePaid(bill.id);
    } catch (e) {
      if (e?.paymentTaken) {
        form.drop("rows", "payLater");
        setConfirming(false);
        setError(
          "The bill was marked paid in HealthRay, but it could not be read back — press Save draft to see it.",
        );
        return;
      }
      setClearError(errorOf(e, "This bill could not be marked as paid in HealthRay"));
      if (e?.response?.data?.version) {
        try {
          onBill(await reread.mutateAsync({ billId: bill.id }));
        } catch {
          setClearError("This bill changed and could not be read again — open it again");
        }
      }
    }
  };

  const healthrayPaid = healthrayPaidOf(billPayments);
  const clearable =
    bill.bill_type !== "credit_note" && (bill.status === "draft" || bill.status === "final");

  const shown = (label, amount, key, tone) => (amount ? total(label, amount, key, tone) : null);
  const total = (label, amount, key, tone = "") => (
    <tr key={key} className={tone ? `bc-t bc-t--${tone}` : "bc-t"}>
      <th scope="row">{label}</th>
      <td>{fromPaise(amount)}</td>
    </tr>
  );
  const over = allotted - balance;

  return (
    <section className="bc-pay" aria-label="Totals and payment">
      <div className="bc-card bc-sum">
        <h3 className="bc-card__heading">Bill Summary</h3>
        <table className="bc-totals" aria-label="Totals">
          <tbody>
            {total("Subtotal", bill.totals.actual, "actual")}
            {total("Discount", bill.totals.discount, "discount")}
            {settings?.gst_enabled ? total("GST", bill.totals.tax, "tax") : null}
            {shown("Claimed", bill.totals.claim, "claim")}
            {shown("Adjustment", bill.totals.adjustment, "adjustment")}
            {shown("Round-off", bill.totals.round_off, "round")}
            {total("Total", bill.totals.payable, "payable", "strong")}
            {total("Paid", bill.totals.paid, "paid")}
            {bill.credits?.credited > 0 && total("Credited", bill.credits.credited, "credited")}
            {bill.credits?.refunded > 0 && total("Refunded", bill.credits.refunded, "refunded")}
            {bill.credits?.credited > 0 &&
              total(
                "Net charged after credit notes",
                bill.totals.payable - bill.credits.credited,
                "net-charged",
                "strong",
              )}
            {bill.credits?.credited > 0 &&
              total(
                "Net paid after refunds",
                bill.totals.paid - (bill.credits.refunded ?? 0),
                "net-paid",
              )}
            {total(
              bill.pay_later && balance > 0 ? "Amount Due (pay later)" : "Amount Due",
              balance,
              "balance",
              balance > 0 ? "due" : "clear",
            )}
          </tbody>
        </table>
        {bill.status !== "cancelled" &&
          balance === 0 &&
          bill.lines.length > 0 &&
          healthrayPaid === 0 && (
            <div className="bc-pay__clear">No payment is needed on this bill.</div>
          )}
      </div>

      <PaymentsReceived bill={bill} payments={billPayments} />

      {afterSummary}

      {bill.status !== "cancelled" && balance === 0 && healthrayPaid > 0 && (
        <div className="bc-card bc-pay__take">
          <h3 className="bc-card__heading">Payment</h3>
          <button type="button" className="bc-pay__hr bc-pay__hr--done" disabled>
            ✓ {HEALTHRAY_LABEL} — {fromPaise(healthrayPaid)}
          </button>
        </div>
      )}

      {bill.status !== "cancelled" && balance > 0 && (
        <div className="bc-card bc-pay__take">
          <h3 className="bc-card__heading">Payment</h3>
          {shiftReminder(shift) === "earlier" && (
            <div className="bc-hint" role="status">
              Your shift has been open since an earlier day — close it on the Shift tab and open
              today&apos;s, so each day&apos;s cash is handed over on its own.
            </div>
          )}
          {shiftClosed && (
            <div className="bc-pay__warn" role="group" aria-label="Open a shift">
              <p>No shift is open, so cash can&apos;t be taken yet. Open one here to carry on.</p>
              <SavedOpenShiftForm />
            </div>
          )}
          <div className="bc-pay__lines">
            {rows.map((row, index) => {
              const rest = dueFor(index);
              const later = isLaterRow(row);
              return (
                <div className="bc-pay__line" key={index}>
                  {rows.length > 1 && (
                    <div className="bc-pay__linehead">
                      <span>Payment {index + 1}</span>
                      <button
                        type="button"
                        className="bc-pay__remove"
                        aria-label={`Remove payment ${index + 1}`}
                        title="Remove"
                        onClick={() => {
                          setRows(rows.filter((_, at) => at !== index));
                          setCapped(null);
                        }}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <div className="bc-pay__fields">
                    <div className="bc-field">
                      <label className="bc-field__lbl" htmlFor={`${modeId}-${index}`}>
                        Mode
                      </label>
                      <select
                        id={`${modeId}-${index}`}
                        className="bc-field__in"
                        value={row.mode}
                        aria-invalid={paiseOf(row.amount) > 0 && !row.mode ? true : undefined}
                        onChange={(e) => setMode(index, e.target.value)}
                      >
                        <option value="" disabled>
                          Choose mode
                        </option>
                        {Object.entries(TAKE_MODE_LABEL).map(([mode, label]) => (
                          <option key={mode} value={mode}>
                            {label}
                          </option>
                        ))}
                        {(depositAvailable > 0 || row.mode === DEPOSIT_MODE) && (
                          <option value={DEPOSIT_MODE}>
                            Deposit ({fromPaise(depositAvailable)} available)
                          </option>
                        )}
                        {((laterOffered && !hasLaterRow) || later) && (
                          <option value={PAY_LATER_MODE}>{PAY_LATER_LABEL}</option>
                        )}
                      </select>
                    </div>
                    <label className="bc-field">
                      <span className="bc-field__lbl">
                        {later ? "Amount to Pay Later" : "Amount Received"}
                      </span>
                      <span className="bc-pay__money">
                        <span aria-hidden="true">₹</span>
                        <input
                          className="bc-field__in"
                          inputMode="decimal"
                          placeholder={toRupees(rest)}
                          value={row.amount}
                          aria-describedby={
                            capped?.index === index ? `bc-pay-cap-${index}` : undefined
                          }
                          onChange={(e) => setAmount(index, e.target.value)}
                        />
                      </span>
                    </label>
                    <button
                      type="button"
                      className="bc-pay__rest"
                      disabled={rest <= 0}
                      aria-label={`Fill payment ${index + 1} with the ${fromPaise(Math.max(0, rest))} still due`}
                      onClick={() => setAmount(index, toRupees(rest))}
                    >
                      Full
                    </button>
                    {capped?.index === index && (
                      <p id={`bc-pay-cap-${index}`} className="bc-pay__cap" role="status">
                        {capped.deposit
                          ? `Only ${fromPaise(capped.most)} can come from the deposit here, so this payment was capped at that.`
                          : `Only ${fromPaise(capped.most)} is still due, so this payment was capped at that.`}
                      </p>
                    )}
                    {row.mode && !NO_REFERENCE.includes(row.mode) && (
                      <label className="bc-field bc-pay__ref">
                        <span className="bc-field__lbl">Reference (optional)</span>
                        <input
                          className="bc-field__in"
                          maxLength={60}
                          placeholder={REFERENCE_HINT[row.mode]}
                          value={row.reference}
                          onChange={(e) => change(index, { reference: e.target.value })}
                        />
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            className="bc-pay__split"
            disabled={rows.length >= 10 || remaining <= 0}
            onClick={() => setRows([...rows, emptyPaymentRow()])}
          >
            <Plus size={14} aria-hidden="true" />
            Split payment
          </button>

          {bill.bill_date && bill.bill_date < istToday() && (
            <div className="bc-hint bc-pay__olddate" role="note">
              Bill dated {longDay(bill.bill_date)} · this payment is recorded today, in your shift.
            </div>
          )}

          <dl className="bc-pay__mini">
            <div>
              <dt>Due</dt>
              <dd>{fromPaise(balance)}</dd>
            </div>
            <div>
              <dt>Receiving</dt>
              <dd>{fromPaise(entered)}</dd>
            </div>
            {laterAmount > 0 && (
              <div className="bc-pay__laterdue">
                <dt>{PAY_LATER_LABEL}</dt>
                <dd>{fromPaise(laterAmount)}</dd>
              </div>
            )}
            {over > 0 ? (
              <div className="bc-pay__over">
                <dt>Too much</dt>
                <dd>{fromPaise(over)} more than due</dd>
              </div>
            ) : (
              <div className={leftAfter === 0 ? "bc-pay__left--done" : "bc-pay__left"}>
                <dt>Balance</dt>
                <dd aria-label="Remaining balance">{fromPaise(leftAfter)}</dd>
              </div>
            )}
          </dl>

          {missingMode && (
            <div className="bc-hint" role="alert">
              Choose how the patient paid — cash, card or UPI.
            </div>
          )}

          {laterShortText && (
            <div className="bc-hint" role="alert">
              {laterShortText}
            </div>
          )}

          {depositOver && (
            <div className="bc-hint" role="alert">
              The deposit holds {fromPaise(depositAvailable)} — lower the deposit payment.
            </div>
          )}

          {finishes && stillOnFloor && (
            <div className="bc-hint" role="note">
              Still on the floor — anything added after this goes on a new bill.
            </div>
          )}

          <div className="bc-pay__gowrap">
            <button
              type="button"
              className="bc-pay__go"
              aria-describedby={blockedBy.length ? "bc-pay-why" : undefined}
              disabled={
                (entered <= 0 && !finishes) ||
                allotted > balance ||
                laterShort ||
                (hasLaterRow && !laterOffered) ||
                missingMode ||
                depositOver ||
                cashWithoutShift ||
                opening ||
                busy
              }
              onClick={shiftCheck.guard(pay)}
            >
              <CreditCard size={18} aria-hidden="true" />
              {take.isPending
                ? "Taking payment…"
                : final.isPending
                  ? "Finalising…"
                  : entered <= 0 && finishes
                    ? "Finalise & print"
                    : finishes
                      ? "Take payment & print"
                      : "Take payment"}
              {entered > 0 && !busy ? (
                <span className="bc-pay__goamt">{fromPaise(entered)}</span>
              ) : null}
            </button>
            {blockedBy.length > 0 && !busy && (
              <div id="bc-pay-why" className="bc-pay__why" role="tooltip">
                <strong>Can&apos;t take this payment yet</strong>
                <ul>
                  {blockedBy.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {clearable && (
            <button
              type="button"
              className="bc-pay__hr"
              disabled={busy || clear.isPending || opening}
              onClick={shiftCheck.guard(() => {
                setClearError(null);
                setHrParts([hrPart()]);
                setConfirming(true);
              })}
            >
              {HEALTHRAY_LABEL}
            </button>
          )}

          {laterOffered && !hasLaterRow && (
            <label className="bc-pay__later">
              <input
                type="checkbox"
                checked={payLater}
                onChange={(e) => onPayLater(e.target.checked)}
              />
              <span>Pay later</span>
            </label>
          )}
        </div>
      )}

      {form.restored && (
        <div className="bc-note" role="status">
          Restored what you&apos;d typed before the page reloaded.
        </div>
      )}
      {note && <div className="bc-note">{note}</div>}
      {error && <div className="bc-err">{error}</div>}
      {final.error && <div className="bc-err">{final.error}</div>}

      <PdfViewer pdf={final.printing} onClose={final.closePrinting} />

      {shiftCheck.dialog}

      <ConfirmModal
        open={confirming}
        title="Mark as paid in HealthRay?"
        variant="primary"
        confirmLabel={clear.isPending ? "Marking…" : `Mark ${fromPaise(balance)} paid`}
        cancelLabel="Cancel"
        busy={clear.isPending}
        confirmDisabled={!!hrProblem}
        error={clearError}
        message={
          <div className="bc-hr-confirm">
            <dl className="bc-hr-confirm__facts">
              <div>
                <dt>Patient</dt>
                <dd>
                  {patient?.name || "—"}
                  {patient?.fileNo ? ` · ${patient.fileNo}` : ""}
                </dd>
              </div>
              <div>
                <dt>Bill</dt>
                <dd>{bill.bill_no || "Draft"}</dd>
              </div>
              <div>
                <dt>Amount</dt>
                <dd>{fromPaise(balance)}</dd>
              </div>
            </dl>
            {hrParts.map((part, index) => (
              <div className="bc-hr-confirm__part" key={index}>
                {hrParts.length > 1 && (
                  <div className="bc-hr-confirm__parthead">
                    <span>Part {index + 1}</span>
                    <button
                      type="button"
                      className="bc-hr-confirm__remove"
                      aria-label={`Remove part ${index + 1}`}
                      title="Remove"
                      disabled={clear.isPending}
                      onClick={() => {
                        const left = hrParts.filter((_, at) => at !== index);
                        setHrParts(left.length === 1 ? [{ ...left[0], amount: "" }] : left);
                      }}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  </div>
                )}
                <div className="bc-hr-confirm__mode">
                  <PaidModeFields
                    label={hrParts.length > 1 ? "Mode" : "How did the patient pay in HealthRay?"}
                    placeholder="Choose mode"
                    value={part}
                    onChange={(next) => changeHrPart(index, next)}
                  />
                  {hrParts.length > 1 && (
                    <label className="bc-field">
                      <span className="bc-field__lbl">Amount</span>
                      <input
                        className="bc-field__in"
                        inputMode="decimal"
                        placeholder="₹"
                        value={part.amount}
                        aria-invalid={paiseOf(part.amount) <= 0 ? true : undefined}
                        onChange={(e) =>
                          changeHrPart(index, { ...part, amount: moneyTyped(e.target.value) })
                        }
                      />
                    </label>
                  )}
                </div>
              </div>
            ))}
            <button
              type="button"
              className="bc-hr-confirm__split"
              disabled={clear.isPending || hrParts.length >= 10}
              onClick={() =>
                setHrParts(
                  hrParts.length === 1
                    ? [{ ...hrParts[0], amount: "" }, hrPart()]
                    : [...hrParts, hrPart(toRupees(balance - hrEntered))],
                )
              }
            >
              <Plus size={14} aria-hidden="true" />
              Split payment
            </button>
            {hrParts.length > 1 && (
              <p className="bc-hr-confirm__sum" role="status">
                Entered {fromPaise(hrEntered)} · Left {fromPaise(balance - hrEntered)}
              </p>
            )}
            {hrProblem ? (
              <p className="bc-hr-confirm__need" role="status">
                {hrProblem}
              </p>
            ) : null}
            <p className="bc-hr-confirm__note">
              This clears the bill in Scribe. No money is taken here and it is not added to the cash
              drawer.{bill.status === "draft" ? " The bill is also made final." : ""}
            </p>
          </div>
        }
        onConfirm={clearInHealthray}
        onCancel={() => {
          if (!clear.isPending) setConfirming(false);
        }}
      />
    </section>
  );
}
