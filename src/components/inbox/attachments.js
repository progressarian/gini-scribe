import api from "../../services/api";

export const ATTACHMENT_TYPES = [
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/heic",
  "image/heif",
  "image/webp",
  "application/pdf",
];
const MAX_BYTES = 10 * 1024 * 1024;

export const sizeText = (bytes) => {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};

export const extensionOf = (name) =>
  (name?.includes(".") ? name.split(".").pop() : "FILE").toUpperCase().slice(0, 4);

export const sortPicked = (files) => {
  const wrongType = files.filter((file) => !ATTACHMENT_TYPES.includes(file.type));
  const tooBig = files.filter(
    (file) => ATTACHMENT_TYPES.includes(file.type) && file.size > MAX_BYTES,
  );
  const accepted = files
    .filter((file) => !wrongType.includes(file) && !tooBig.includes(file))
    .map((file) => ({ id: crypto.randomUUID(), file }));
  const skipped = [
    wrongType.length ? `${wrongType.length} not an image or PDF` : null,
    tooBig.length ? `${tooBig.length} larger than 10 MB` : null,
  ].filter(Boolean);
  return { accepted, problem: skipped.length ? `Skipped ${skipped.join(", ")}` : "" };
};

const base64Of = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error || new Error("Could not read the file"));
    reader.readAsDataURL(file);
  });

export const uploadAttachment = async (conversationId, file, onPercent) => {
  const base64 = await base64Of(file);
  const { data } = await api.post(
    `/api/conversations/${conversationId}/attachments`,
    { base64, mediaType: file.type, fileName: file.name },
    {
      onUploadProgress: ({ loaded, total }) => {
        if (total) onPercent(Math.min(99, Math.round((loaded / total) * 100)));
      },
    },
  );
  return {
    attachment_path: data.attachment_path,
    attachment_mime: data.attachment_mime,
    attachment_name: data.attachment_name,
  };
};
