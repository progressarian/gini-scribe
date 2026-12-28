import { useState } from "react";
import { downloadFile } from "../../lib/downloadBlob";
import { reportChatLink } from "../../lib/reportChat";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";

const TAB_BLOCKED = "The browser blocked WhatsApp. Allow pop-ups for this site and try again";

export default function useReportChat(loadReport) {
  const [busy, setBusy] = useState(false);

  const start = async () => {
    const tab = window.open("", "_blank");
    if (!tab) return toast(TAB_BLOCKED, "error", 6000);
    let chatOpen = false;
    setBusy(true);
    try {
      const { documentId, fileName } = await loadReport();
      const href = await reportChatLink(documentId);
      tab.opener = null;
      tab.location.href = href;
      chatOpen = true;
      await downloadFile(`/api/documents/${documentId}/stream`, fileName);
      toast(`Downloaded ${fileName}. Attach it in the chat`, "success", 10000);
    } catch (e) {
      if (!chatOpen) tab.close();
      toast(errorOf(e, e?.message || "Could not open WhatsApp. Try again"), "error", 6000);
    } finally {
      setBusy(false);
    }
  };

  return { busy, start };
}
