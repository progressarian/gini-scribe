import cors from "cors";

const ONE_YEAR = 365 * 24 * 60 * 60;

export const parseOrigins = (text) =>
  String(text || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/+$/, ""))
    .filter(Boolean);

const allowedOrigins = parseOrigins(process.env.CORS_ORIGINS);

if (!allowedOrigins.length) {
  console.warn("⚠️  CORS_ORIGINS is not set — any website's scripts can call this API");
}

export const corsPolicy = cors(allowedOrigins.length ? { origin: allowedOrigins } : {});

export function framePolicy(path, origins) {
  if (!path.startsWith("/api/")) return "frame-ancestors 'self'";
  return origins.length ? `frame-ancestors 'self' ${origins.join(" ")}` : null;
}

export function securityHeaders(req, res, next) {
  res.removeHeader("X-Powered-By");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  const frames = framePolicy(req.path, allowedOrigins);
  if (frames) res.setHeader("Content-Security-Policy", frames);
  if (req.secure) res.setHeader("Strict-Transport-Security", `max-age=${ONE_YEAR}`);
  next();
}
