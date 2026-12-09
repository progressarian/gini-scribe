// Android App Links / iOS universal links for the patient app. They make
// https://<site>/r/<token> (the WhatsApp report link) open the My Gini app
// directly when it is installed. Built from env so a new signing key needs no
// code change:
//   ANDROID_CERT_SHA256S — comma-separated SHA-256 cert fingerprints (Play
//                          Console → App integrity → App signing, plus upload key)
//   IOS_TEAM_ID          — Apple developer team id
// Mounted outside /api and before express.static, which ignores dot-folders.
import { Router } from "express";

const ANDROID_PACKAGE = "com.gini.myhealthgenie";
const IOS_BUNDLE_ID = "com.gini.myhealthgenie";
const LINK_PATHS = ["/r/*"];

const router = Router();

const fingerprints = () =>
  String(process.env.ANDROID_CERT_SHA256S || "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));

router.get("/.well-known/assetlinks.json", (req, res) => {
  res.type("application/json").json(
    fingerprints().length
      ? [
          {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: {
              namespace: "android_app",
              package_name: ANDROID_PACKAGE,
              sha256_cert_fingerprints: fingerprints(),
            },
          },
        ]
      : [],
  );
});

router.get("/.well-known/apple-app-site-association", (req, res) => {
  const team = String(process.env.IOS_TEAM_ID || "").trim();
  res.type("application/json").json({
    applinks: {
      apps: [],
      details: team ? [{ appID: `${team}.${IOS_BUNDLE_ID}`, paths: LINK_PATHS }] : [],
    },
  });
});

export default router;
