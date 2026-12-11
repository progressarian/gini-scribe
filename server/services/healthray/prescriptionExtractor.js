import { MODELS, cachedSystem, callAnthropic, textOf } from "../ai/anthropic.js";
import { fileBlock } from "../ai/images.js";
import { CLINICAL_EXTRACTION_PROMPT, repairAndParseJSON } from "./parser.js";

function detectMediaType(buffer) {
  const b = new Uint8Array(buffer.slice(0, 8));

  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "application/pdf";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46) return "image/webp";

  return "image/jpeg";
}

export async function downloadFile(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);

  const contentType = res.headers.get("content-type") || "";
  if (contentType.startsWith("text/") || contentType.includes("xml")) {
    throw new Error(`URL returned non-file content (${contentType}) — URL may have expired`);
  }

  const buffer = await res.arrayBuffer();
  const base64 = Buffer.from(buffer).toString("base64");
  return { base64, buffer };
}

export async function extractFromFile(base64, buffer) {
  const message = await callAnthropic("scanned_rx", {
    model: MODELS.sonnet,
    max_tokens: 24000,
    system: cachedSystem(CLINICAL_EXTRACTION_PROMPT),
    messages: [
      {
        role: "user",
        content: [
          await fileBlock(base64, detectMediaType(buffer)),
          {
            type: "text",
            text: "Parse the clinical content of this prescription into the unified JSON schema described in the system prompt. Treat the prescription image/PDF as the clinical note — apply all the same section/date/diagnosis/medication rules.",
          },
        ],
      },
    ],
  });
  const text = textOf(message);
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("Claude returned no JSON");

  const parsed = repairAndParseJSON(jsonMatch[0]);
  if (!parsed) throw new Error("Claude returned unparseable JSON");
  return parsed;
}

export async function extractPrescription(fileUrl) {
  const { base64, buffer } = await downloadFile(fileUrl);
  return extractFromFile(base64, buffer);
}
