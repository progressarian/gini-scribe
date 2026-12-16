import pool from "../config/db.js";
import { createRateLimiter } from "./cron/lowPriority.js";
import { prescriptionLayoutChangedAt } from "./prescriptionFooter.js";
import { generatePrescriptionPdf } from "./prescriptionHtmlPdf.js";

const CACHE_MS = 5 * 60 * 1000;
const CACHE_MAX = 30;
const renderGate = createRateLimiter({ ratePerSec: 2, maxConcurrent: 2 });
const cache = new Map();

async function issuedData(documentId) {
  const { rows } = await pool.query(
    `SELECT extracted_data FROM documents
      WHERE id = $1 AND doc_type = 'prescription'
        AND extracted_data ? 'issuedContent'`,
    [documentId],
  );
  return rows[0]?.extracted_data ?? null;
}

async function render(data) {
  const release = await renderGate.acquire();
  try {
    return Buffer.from(await generatePrescriptionPdf(data));
  } finally {
    release();
  }
}

export async function currentLayoutCopy(documentId) {
  try {
    const changedAt = await prescriptionLayoutChangedAt();
    if (!changedAt) return null;
    const key = `${documentId}:${changedAt.getTime()}`;
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return await hit.file;
    cache.delete(key);

    const data = await issuedData(documentId);
    if (!data || new Date(data.layoutReadAt) >= changedAt) return null;

    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    const file = render(data);
    cache.set(key, { file, until: Date.now() + CACHE_MS });
    file.catch(() => cache.delete(key));
    return await file;
  } catch (e) {
    console.error(`[prescription copy ${documentId}] using the stored file:`, e.message);
    return null;
  }
}
