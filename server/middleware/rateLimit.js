import rateLimit from "express-rate-limit";

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: {
    error: "Too many login attempts. Please try again after 15 minutes.",
  },
});

export const pinAccountLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  keyGenerator: (req) => `pin_${String(req.body?.doctor_id ?? "unknown")}`,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
  message: {
    error: "Too many wrong PIN attempts for this account. Please try again after 1 minute.",
  },
});

export const ownPinLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  keyGenerator: (req) => `own_pin_${req.doctor?.doctor_id}`,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
  message: { error: "Too many wrong PIN attempts. Please try again after 1 minute." },
});

export const ipLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.doctor,
  message: { error: "Too many requests. Please try again later." },
});

export const userLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.API_USER_RATE_LIMIT) || 3000,
  keyGenerator: (req) => `user_${req.doctor?.doctor_id}`,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !req.doctor,
  validate: { xForwardedForHeader: false, keyGeneratorIpFallback: false },
  message: { error: "Too many requests. Please slow down." },
});
