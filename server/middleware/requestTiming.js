import { currentRequest, recordRequest, withRequest } from "../services/requestTiming.js";

const routeName = (req) =>
  `${req.method} ${req.route ? `${req.baseUrl}${req.route.path}` : "(no route)"}`;

export default function requestTiming(req, res, next) {
  if (!req.path.startsWith("/api/")) return next();
  return withRequest(() => {
    const store = currentRequest();
    const startedAt = performance.now();
    res.on("finish", () => recordRequest(routeName(req), performance.now() - startedAt, store));
    next();
  });
}
