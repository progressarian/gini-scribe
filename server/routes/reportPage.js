import { readFile } from "node:fs/promises";
import { Router } from "express";
import { reportLinkUrl } from "../services/patientApp/reportLinks.js";

const IOS_APP_ID = "6787960972";

export const withAppBanner = (html, token) =>
  html.replace(
    "</head>",
    `<meta name="apple-itunes-app" content="app-id=${IOS_APP_ID}, app-argument=${reportLinkUrl(token)}" /><meta name="robots" content="noindex" /></head>`,
  );

export default function reportPage(indexFile) {
  const router = Router();
  router.get("/r/:token([A-Za-z0-9_-]{43})", async (req, res, next) => {
    try {
      const html = await readFile(indexFile, "utf8");
      res.set("Cache-Control", "no-cache");
      res.set("Referrer-Policy", "no-referrer");
      res.type("html").send(withAppBanner(html, req.params.token));
    } catch {
      next();
    }
  });
  return router;
}
