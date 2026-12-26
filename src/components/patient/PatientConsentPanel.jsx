import { useState } from "react";
import LoadingRows from "../giniflow/LoadingRows.jsx";
import ConfirmModal from "../ui/ConfirmModal.jsx";
import ConsentDialog from "./ConsentDialog.jsx";
import { usePatientConsents, useSaveConsents } from "../../queries/hooks/usePatientConsents.js";
import { CONSENT_PURPOSES, CONSENT_STATUS_LABEL } from "../../../shared/privacyConsent.js";
import "./Consents.css";

const when = (at) =>
  new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });

const madeBy = (row) =>
  [
    when(row.created_at),
    row.given_by === "guardian" && `answered by ${row.guardian_name} (${row.guardian_relation})`,
    `recorded by ${row.captured_by_name || "former staff"}`,
  ]
    .filter(Boolean)
    .join(" · ");

const purposeLabel = (value) => CONSENT_PURPOSES.find((p) => p.value === value)?.label || value;

export default function PatientConsentPanel({ patientId, name, fileNo }) {
  const { data, isPending, isError, refetch } = usePatientConsents(patientId);
  const save = useSaveConsents(patientId);
  const [editing, setEditing] = useState(false);
  const [withdrawing, setWithdrawing] = useState(null);

  const withdraw = async () => {
    try {
      await save.mutateAsync({ [withdrawing.value]: "withdrawn" });
      setWithdrawing(null);
    } catch {
      return;
    }
  };

  const latest = data?.history[0];
  const answered = {
    ...Object.fromEntries(
      Object.entries(data?.current || {})
        .filter(([, row]) => row && row.status !== "withdrawn")
        .map(([purpose, row]) => [purpose, row.status]),
    ),
    ...(latest?.given_by === "guardian" && {
      given_by: "guardian",
      guardian_name: latest.guardian_name,
      guardian_relation: latest.guardian_relation,
    }),
    ...(data?.minor && { given_by: "guardian" }),
  };

  return (
    <section className="consent-panel" aria-labelledby="consent-panel-title">
      <div className="consent-panel__head">
        <h2 className="consent-panel__title" id="consent-panel-title">
          Privacy consent
        </h2>
        {data && (
          <button type="button" className="consent-panel__btn" onClick={() => setEditing(true)}>
            {data.history.length ? "Change answers" : "Record answers"}
          </button>
        )}
      </div>
      {isPending && <LoadingRows label="Loading the consent record…" type="lines" rows={3} />}
      {isError && (
        <p className="consent-panel__error" role="alert">
          Unable to load the consent record.{" "}
          <button type="button" className="consent-panel__btn" onClick={() => refetch()}>
            Try again
          </button>
        </p>
      )}
      {data && (
        <ul className="consent-panel__list">
          {CONSENT_PURPOSES.map((p) => {
            const row = data.current[p.value];
            return (
              <li key={p.value} className="consent-panel__row">
                <span>
                  {p.label}:{" "}
                  <span
                    className={`consent-panel__status consent-panel__status--${row?.status || "none"}`}
                  >
                    {row ? CONSENT_STATUS_LABEL[row.status] : "Not recorded"}
                  </span>
                  {row && <span className="consent-panel__meta">{madeBy(row)}</span>}
                </span>
                {row?.status === "granted" && (
                  <button
                    type="button"
                    className="consent-panel__btn"
                    onClick={() => setWithdrawing(p)}
                    aria-label={`Withdraw ${p.label.toLowerCase()} consent`}
                  >
                    Withdraw
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {data?.history.length > 0 && (
        <details className="consent-panel__history">
          <summary>History ({data.history.length})</summary>
          <ul>
            {data.history.map((row) => (
              <li key={row.id}>
                {purposeLabel(row.purpose)}: {CONSENT_STATUS_LABEL[row.status]} · {madeBy(row)} ·
                notice {row.notice_version}
              </li>
            ))}
          </ul>
        </details>
      )}
      {editing && (
        <ConsentDialog
          patientId={patientId}
          name={name}
          fileNo={fileNo}
          minor={data.minor}
          initial={answered}
          onClose={() => setEditing(false)}
        />
      )}
      <ConfirmModal
        open={Boolean(withdrawing)}
        title="Withdraw consent"
        message={
          withdrawing && (
            <>
              <b>{[name, fileNo].filter(Boolean).join(" · ")}</b>
              <br />
              {withdrawing.label} will be recorded as withdrawn. The earlier agreement stays in the
              history.
              {withdrawing.value === "messages" &&
                " The system will stop sending WhatsApp, SMS and app messages, except login codes."}
              {withdrawing.value === "care_records" &&
                " Existing records are not deleted. Log a request under Settings → Privacy if the patient wants that."}
            </>
          )
        }
        confirmLabel={save.isPending ? "Saving…" : "Withdraw consent"}
        busy={save.isPending}
        error={save.isError ? "Could not save the withdrawal. Try again." : null}
        onConfirm={withdraw}
        onCancel={() => setWithdrawing(null)}
      />
    </section>
  );
}
