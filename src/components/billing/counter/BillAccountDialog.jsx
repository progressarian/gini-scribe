import { useId, useState } from "react";
import { UserRoundPen } from "lucide-react";
import { useBillAccount, useMoveBillAccount } from "../../../queries/hooks/useBilling";
import Checkbox from "../../ui/Checkbox";
import Dropdown from "../../ui/Dropdown";
import TextArea from "../../ui/TextArea";
import RequestDialog, { RequestFacts } from "../RequestDialog";
import { errorOf, fromPaise, requestErrorOf } from "../format";
import { takenModeText } from "./lineText";

const REASON_MAX = 300;

const timeText = (iso) =>
  new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

const defaultPayments = (account) =>
  account.payments
    .filter((payment) => payment.received_by === (account.made_by?.id ?? null))
    .map((payment) => payment.id);

export default function BillAccountDialog({ billId, onClose, onMoved }) {
  const { data: account, error: loadError, isFetching, refetch } = useBillAccount(billId);
  const move = useMoveBillAccount();
  const [staffId, setStaffId] = useState("");
  const [picked, setPicked] = useState(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const id = useId();

  const chosen = picked ?? (account ? defaultPayments(account) : []);
  const staff = account?.staff.find((person) => String(person.id) === staffId);
  const moving = (account?.payments ?? []).filter(
    (payment) => chosen.includes(payment.id) && payment.received_by !== staff?.id,
  );
  const chosenTotal = (account?.payments ?? [])
    .filter((payment) => chosen.includes(payment.id))
    .reduce((sum, payment) => sum + payment.amount, 0);
  const changes = Boolean(staff) && (staff.id !== account.made_by?.id || moving.length > 0);

  const toggle = (paymentId) =>
    setPicked(
      chosen.includes(paymentId)
        ? chosen.filter((one) => one !== paymentId)
        : [...chosen, paymentId],
    );

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    try {
      onMoved(
        await move.mutateAsync({
          billId,
          version: account.version,
          staff_id: staff.id,
          payment_ids: chosen,
          reason: reason.trim(),
        }),
      );
    } catch (err) {
      setError(requestErrorOf(err, "The bill could not be moved"));
      if (err?.response?.status === 409) refetch();
    }
  };

  return (
    <RequestDialog
      title="Change the staff account on this bill"
      icon={UserRoundPen}
      error={error}
      submitLabel={move.isPending ? "Moving…" : "Move bill"}
      submitDisabled={!changes || !reason.trim() || move.isPending || isFetching}
      onClose={() => {
        if (!move.isPending) onClose();
      }}
      onSubmit={submit}
    >
      {!account && !loadError ? <p role="status">Loading…</p> : null}
      {loadError && !account ? (
        <p className="bill-dialog__error" role="alert">
          {errorOf(loadError, "This bill's account could not be loaded")}{" "}
          <button type="button" className="flow-btn flow-btn-ghost" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      ) : null}
      {account ? (
        <>
          <RequestFacts
            facts={[
              [
                "Patient",
                [account.patient.name, account.patient.file_no].filter(Boolean).join(" · "),
              ],
              ["Bill", account.bill_no],
              ["Now under", account.made_by?.name ?? "Not recorded"],
            ]}
          />
          <div className="fset__field">
            <label htmlFor={`${id}-staff`} id={`${id}-staff-label`}>
              Move to (required)
            </label>
            <Dropdown
              id={`${id}-staff`}
              value={staffId}
              placeholder="Choose the staff account"
              options={account.staff.map((person) => ({
                value: String(person.id),
                label: person.name,
              }))}
              onChange={setStaffId}
            />
          </div>
          {account.payments.length ? (
            <fieldset className="bill-account__payments">
              <legend>Payments to move with it</legend>
              <div className="bill-account__list">
                {account.payments.map((payment) => (
                  <label key={payment.id} className="bill-account__payment">
                    <Checkbox
                      checked={chosen.includes(payment.id)}
                      onChange={() => toggle(payment.id)}
                    />
                    <span className="bill-account__mode">
                      {takenModeText(payment.mode, payment.upi_app)}
                      <small>
                        Taken by {payment.received_by_name ?? "not recorded"} ·{" "}
                        {timeText(payment.received_at)}
                      </small>
                    </span>
                    <strong>{fromPaise(payment.amount)}</strong>
                  </label>
                ))}
                <p className="bill-account__total" role="status">
                  <span>
                    {chosen.length} of {account.payments.length} selected
                  </span>
                  <strong>{fromPaise(chosenTotal)}</strong>
                </p>
              </div>
            </fieldset>
          ) : null}
          <section className="bill-account__effects">
            <h3>What happens</h3>
            <ul>
              <li>
                The bill and the ticked payments will count in{" "}
                <strong>{staff?.name ?? "the new account"}</strong>&apos;s collections.
              </li>
              <li>A closed shift&apos;s expected cash is worked out again.</li>
              <li>Amounts, bill number and receipts stay the same.</li>
            </ul>
          </section>
          <div className="fset__field">
            <label htmlFor={`${id}-reason`}>Reason (required)</label>
            <TextArea
              id={`${id}-reason`}
              className="jb-assign"
              rows={2}
              maxLength={REASON_MAX}
              required
              placeholder="e.g. Billed while signed in to another account"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>
        </>
      ) : null}
    </RequestDialog>
  );
}
