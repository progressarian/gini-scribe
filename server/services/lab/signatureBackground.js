import { createRequire } from "node:module";
import { decodeDataUri } from "../prescriptionLogo.js";

const require = createRequire(import.meta.url);

const BLOCK = 24;
const PAPER_PERCENTILE = 0.9;
const INK_PERCENTILE = 0.995;
const MIN_CONTRAST = 0.15;
const MAX_INK_SHARE = 0.5;

const bad = (message) => Object.assign(new Error(message), { status: 400 });

const percentile = (values, share) =>
  values.sort((a, b) => a - b)[Math.floor((values.length - 1) * share)];

function paperBlocks(pixels, width, height) {
  const columns = Math.ceil(width / BLOCK);
  const rows = Math.ceil(height / BLOCK);
  const blocks = Buffer.alloc(columns * rows * 3);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const top = Math.max(0, (row - 1) * BLOCK);
      const bottom = Math.min(height, (row + 2) * BLOCK);
      const left = Math.max(0, (column - 1) * BLOCK);
      const right = Math.min(width, (column + 2) * BLOCK);
      for (let channel = 0; channel < 3; channel++) {
        const values = [];
        for (let y = top; y < bottom; y += 2)
          for (let x = left; x < right; x += 2) values.push(pixels[(y * width + x) * 3 + channel]);
        blocks[(row * columns + column) * 3 + channel] = percentile(values, PAPER_PERCENTILE);
      }
    }
  }
  return { blocks, columns, rows };
}

export async function removeSignatureBackground(dataUri) {
  const sharp = require("sharp");
  const { data: pixels, info } = await sharp(decodeDataUri(dataUri).buf)
    .flatten({ background: "#ffffff" })
    .toColourspace("srgb")
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const { blocks, columns, rows } = paperBlocks(pixels, width, height);
  const paper = await sharp(blocks, { raw: { width: columns, height: rows, channels: 3 } })
    .resize(width, height, { fit: "fill", kernel: "cubic" })
    .raw()
    .toBuffer();

  const contrast = new Float32Array(width * height);
  for (let i = 0; i < contrast.length; i++) {
    for (let channel = 0; channel < 3; channel++) {
      const at = i * 3 + channel;
      const darker = (paper[at] - pixels[at]) / Math.max(1, paper[at]);
      contrast[i] = Math.max(contrast[i], darker);
    }
  }
  const ink = percentile(Float32Array.from(contrast), INK_PERCENTILE);
  if (ink < MIN_CONTRAST)
    throw bad("Could not find a dark signature on light paper. Try a clearer photo");

  const from = ink * 0.25;
  const full = ink * 0.65;
  const out = Buffer.alloc(width * height * 4);
  let inked = 0;
  for (let i = 0; i < contrast.length; i++) {
    const alpha = Math.min(1, Math.max(0, (contrast[i] - from) / (full - from)));
    if (!alpha) continue;
    if (alpha > 0.5) inked += 1;
    for (let channel = 0; channel < 3; channel++) {
      const at = i * 3 + channel;
      const color = (pixels[at] - (1 - alpha) * paper[at]) / alpha;
      out[i * 4 + channel] = Math.min(255, Math.max(0, Math.round(color)));
    }
    out[i * 4 + 3] = Math.round(alpha * 255);
  }
  if (inked / contrast.length > MAX_INK_SHARE)
    throw bad("Could not separate the signature from its background. Try a clearer photo");

  const png = await sharp(out, { raw: { width, height, channels: 4 } })
    .png()
    .toBuffer();
  return `data:image/png;base64,${png.toString("base64")}`;
}
