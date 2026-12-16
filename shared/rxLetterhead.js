import { TUBE_HEX_PATTERN } from "./labLabels.js";

export const RX_COLOR_PATTERN = TUBE_HEX_PATTERN;

export const DEFAULT_RX_BAND_COLOR = "#0E2240";

export const RX_HEADER_LIMITS = { tagline: 120, email: 120, website: 120, registration: 160 };

export const RX_FOOTER_LIMITS = { note: 300 };

export const DEFAULT_RX_HEADER = {
  showLogo: true,
  showName: true,
  showAccreditation: true,
  showCredentials: true,
  tagline: "",
  email: "",
  website: "",
  registration: "",
  color: DEFAULT_RX_BAND_COLOR,
};

export const DEFAULT_RX_FOOTER = {
  showNextVisit: true,
  showAppLogo: true,
  note: "",
  color: DEFAULT_RX_BAND_COLOR,
};

export const normalizeRxColor = (raw) => {
  const color = String(raw ?? "")
    .trim()
    .toUpperCase();
  return RX_COLOR_PATTERN.test(color) ? color : DEFAULT_RX_BAND_COLOR;
};

const MIN_CONTRAST = 4.5;
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

const luminance = (rgb) => {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a, b) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
};

export function rxBandColors(raw) {
  const color = normalizeRxColor(raw);
  const band = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
  const ink = contrast(band, WHITE) >= MIN_CONTRAST ? WHITE : BLACK;
  const readable = (from) => {
    for (let percent = from; percent < 100; percent += 2) {
      const blended = ink.map((c, i) => (c * percent + band[i] * (100 - percent)) / 100);
      if (contrast(blended, band) >= MIN_CONTRAST) return percent / 100;
    }
    return 1;
  };
  const inkAt = (alpha) => `rgba(${ink.join(",")},${alpha})`;
  return {
    color,
    darkText: ink === BLACK,
    ink: inkAt(1),
    soft: inkAt(readable(72)),
    faint: inkAt(readable(50)),
    line: inkAt(0.12),
  };
}

const normalizeLike = (defaults, limits, raw) => {
  const given = raw && typeof raw === "object" ? raw : {};
  return Object.fromEntries(
    Object.entries(defaults).map(([key, fallback]) => {
      if (typeof fallback === "boolean")
        return [key, typeof given[key] === "boolean" ? given[key] : fallback];
      if (key === "color") return [key, normalizeRxColor(given[key])];
      return [
        key,
        String(given[key] ?? "")
          .trim()
          .slice(0, limits[key]),
      ];
    }),
  );
};

export function normalizeRxHeader(raw) {
  const header = normalizeLike(DEFAULT_RX_HEADER, RX_HEADER_LIMITS, raw);
  return { ...header, showName: header.showName || !header.showLogo };
}

export const normalizeRxFooterOptions = (raw) =>
  normalizeLike(DEFAULT_RX_FOOTER, RX_FOOTER_LIMITS, raw);
