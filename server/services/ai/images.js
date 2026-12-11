import sharp from "sharp";

const MAX_IMAGE_BASE64_BYTES = 4.5 * 1024 * 1024;
const MAX_IMAGE_EDGE = 1568;

const ATTEMPTS = [
  { maxDim: MAX_IMAGE_EDGE, quality: 90 },
  { maxDim: MAX_IMAGE_EDGE, quality: 75 },
  { maxDim: 1280, quality: 65 },
  { maxDim: 1024, quality: 60 },
  { maxDim: 800, quality: 50 },
];

async function longestEdge(buffer) {
  const { width = 0, height = 0 } = await sharp(buffer, { failOn: "none" }).metadata();
  return Math.max(width, height);
}

export async function compressImageSource(source) {
  if (!source || source.type !== "base64" || typeof source.data !== "string") return source;
  if (!source.media_type?.startsWith("image/")) return source;

  try {
    const input = Buffer.from(source.data, "base64");
    const fits = Buffer.byteLength(source.data, "utf8") <= MAX_IMAGE_BASE64_BYTES;
    if (fits && (await longestEdge(input)) <= MAX_IMAGE_EDGE) return source;

    for (const { maxDim, quality } of ATTEMPTS) {
      const output = await sharp(input, { failOn: "none" })
        .rotate()
        .resize({ width: maxDim, height: maxDim, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
      const data = output.toString("base64");
      if (Buffer.byteLength(data, "utf8") <= MAX_IMAGE_BASE64_BYTES) {
        return { type: "base64", media_type: "image/jpeg", data };
      }
    }
  } catch (err) {
    console.error("sharp compress failed:", err.message);
  }
  return source;
}

export async function compressMessagesImages(messages) {
  return Promise.all(
    messages.map(async (m) => {
      if (!m || !Array.isArray(m.content)) return m;
      const content = await Promise.all(
        m.content.map(async (c) => {
          if (c?.type !== "image") return c;
          const source = await compressImageSource(c.source);
          return source === c.source ? c : { ...c, source };
        }),
      );
      return { ...m, content };
    }),
  );
}

export async function fileBlock(base64, mediaType) {
  const source = { type: "base64", media_type: mediaType, data: base64 };
  if (mediaType === "application/pdf") return { type: "document", source };
  return { type: "image", source: await compressImageSource(source) };
}
