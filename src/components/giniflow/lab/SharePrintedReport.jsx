import { useState } from "react";
import { MessageCircle } from "lucide-react";
import api from "../../../services/api";
import Ico from "../Ico";
import { errorOf } from "../../billing/format";
import { MOBILE_HINT, isValidMobile, toEntryDigits, toLocal10 } from "../../../../shared/phone";

export default function SharePrintedReport({ documentId, patient, phone }) {
  const onFile = toLocal10(phone);
  const [number, setNumber] = useState(onFile);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const valid = isValidMobile(number);

  const share = async () => {
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    setBusy(true);
    setError("");
    try {
      const { data } = await api.post(`/api/documents/${documentId}/share-link`, undefined, {
        silentError: true,
      });
      const href = `https://wa.me/91${number}?text=${encodeURIComponent(data.text)}`;
      if (tab) tab.location.href = href;
      else window.location.href = href;
    } catch (e) {
      tab?.close();
      setError(errorOf(e, "Could not make the report link. Try again"));
    } finally {
      setBusy(false);
    }
  };

  if (!documentId)
    return (
      <p className="prw__note">Approve the results first. Only an approved report is shared.</p>
    );
  return (
    <>
      <label className="prw__field">
        <span>Patient&apos;s WhatsApp number</span>
        <span className="prw__phone">
          <span aria-hidden="true">+91</span>
          <input
            type="tel"
            inputMode="numeric"
            value={number}
            aria-invalid={number && !valid ? true : undefined}
            onChange={(e) => setNumber(toEntryDigits(e.target.value))}
          />
          <button
            type="button"
            className="st-btn prw__share"
            disabled={!valid || busy}
            onClick={share}
          >
            <Ico as={MessageCircle} /> {busy ? "Opening…" : "Share"}
          </button>
        </span>
      </label>
      {!valid ? (
        <p className="prw__note prw__note--warn" role="status">
          {MOBILE_HINT}
        </p>
      ) : number !== onFile ? (
        <p className="prw__note prw__note--warn" role="status">
          This is not the number saved for {patient?.name || "this patient"}. Check it before
          sharing.
        </p>
      ) : null}
      {error ? (
        <p className="prw__note prw__note--warn" role="alert">
          {error}
        </p>
      ) : null}
      <p className="prw__note">
        Opens WhatsApp with a link to the full approved report. You send the message yourself.
      </p>
    </>
  );
}
