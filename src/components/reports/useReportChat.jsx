import { useState } from "react";
import { downloadFile } from "../../lib/downloadBlob";
import { isAppMissing, openChatApp, openChatWeb, reportChatLinks } from "../../lib/reportChat";
import { toast } from "../../stores/uiStore";
import { errorOf } from "../billing/format";

const TOAST_MS = 10000;

export default function useReportChat(loadReport) {
  const [busy, setBusy] = useState(false);

  const start = async () => {
    let waitingTab = isAppMissing() ? window.open("", "_blank") : null;
    setBusy(true);
    try {
      const { documentId, fileName } = await loadReport();
      const links = await reportChatLinks(documentId);
      const inApp = !isAppMissing() && (await openChatApp(links.app));
      const opened = inApp || openChatWeb(links.web, waitingTab ?? undefined);
      waitingTab = null;
      const openWeb = { label: "Open WhatsApp Web", onClick: () => openChatWeb(links.web) };
      await downloadFile(`/api/documents/${documentId}/stream`, fileName);
      if (opened)
        toast(
          `Downloaded ${fileName}. Attach it in the chat`,
          "success",
          TOAST_MS,
          inApp ? openWeb : null,
        );
      else
        toast(
          `Downloaded ${fileName}. The browser blocked the WhatsApp tab`,
          "warn",
          TOAST_MS,
          openWeb,
        );
    } catch (e) {
      waitingTab?.close();
      toast(errorOf(e, e?.message || "Could not open WhatsApp. Try again"), "error", 6000);
    } finally {
      setBusy(false);
    }
  };

  return { busy, start };
}
