import { useState } from "react";
import { Link2, MessageCircle } from "lucide-react";
import api from "../../services/api";
import { toast } from "../../stores/uiStore";
import "./ReportShareButtons.css";

// Copy / WhatsApp the patient's private report link (/r/<token>). The team
// sends the WhatsApp message themselves; the server only mints the link and a
// ready-made message. The same link opens the My Gini app when installed.
export default function ReportShareButtons({
  documentId,
  className = "",
  label = "Share report with patient",
}) {
  const [busy, setBusy] = useState(false);

  const fetchLink = async () => {
    const { data } = await api.post(`/api/documents/${documentId}/share-link`);
    return data;
  };

  const run = async (work) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast(err?.response?.data?.error || "Could not create the report link", "error", 6000);
    } finally {
      setBusy(false);
    }
  };

  const copy = () =>
    run(async () => {
      const { url } = await fetchLink();
      await navigator.clipboard.writeText(url);
      toast("Report link copied", "success");
    });

  const whatsapp = () => {
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    run(async () => {
      const { whatsapp_url: waUrl, text } = await fetchLink();
      if (!waUrl) {
        tab?.close();
        await navigator.clipboard.writeText(text);
        toast("No valid phone on file — message copied instead", "warn", 6000);
        return;
      }
      if (tab) tab.location.href = waUrl;
      else window.location.href = waUrl;
    });
  };

  if (!documentId) return null;
  return (
    <span className={`rsb ${className}`.trim()} role="group" aria-label={label}>
      <button type="button" className="rsb__btn" onClick={copy} disabled={busy}>
        <Link2 size={14} aria-hidden="true" /> Copy link
      </button>
      <button type="button" className="rsb__btn rsb__btn--wa" onClick={whatsapp} disabled={busy}>
        <MessageCircle size={14} aria-hidden="true" /> WhatsApp
      </button>
    </span>
  );
}
