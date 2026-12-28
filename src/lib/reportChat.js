import api from "../services/api";
import { isValidMobile, toLocal10 } from "../../shared/phone";

const APP_OPEN_WAIT_MS = 1500;

let appMissing = false;

export const isAppMissing = () => appMissing;

export async function reportChatLinks(documentId) {
  const { data } = await api.get(`/api/documents/${documentId}/whatsapp-message`, {
    silentError: true,
  });
  const local = toLocal10(data.phone);
  if (!isValidMobile(local)) throw new Error("No valid mobile number is saved for this patient");
  const query = `phone=91${local}&text=${encodeURIComponent(data.text)}`;
  return {
    app: `whatsapp://send?${query}`,
    web: `https://web.whatsapp.com/send?${query}`,
  };
}

function followLink(href) {
  const link = document.createElement("a");
  link.href = href;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function openChatApp(href) {
  return new Promise((resolve) => {
    const finish = (opened) => {
      clearTimeout(timer);
      window.removeEventListener("blur", onLeave);
      appMissing = !opened;
      resolve(opened);
    };
    const onLeave = () => finish(true);
    const timer = setTimeout(() => finish(false), APP_OPEN_WAIT_MS);
    window.addEventListener("blur", onLeave);
    followLink(href);
  });
}

export function openChatWeb(href, tab = window.open("", "_blank")) {
  if (!tab) return false;
  tab.opener = null;
  tab.location.href = href;
  return true;
}
