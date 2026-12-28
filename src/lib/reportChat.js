import api from "../services/api";
import { isValidMobile, toLocal10 } from "../../shared/phone";

export async function reportChatLink(documentId) {
  const { data } = await api.get(`/api/documents/${documentId}/whatsapp-message`, {
    silentError: true,
  });
  const local = toLocal10(data.phone);
  if (!isValidMobile(local)) throw new Error("No valid mobile number is saved for this patient");
  return `https://web.whatsapp.com/send?phone=91${local}&text=${encodeURIComponent(data.text)}`;
}
