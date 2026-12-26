import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { labPrintSettingsSchema, labReportLayoutSchema } from "../schemas/index.js";
import { getPrintDefaults, savePrintDefaults } from "../services/lab/labPrintDefaults.js";
import { labReportPreviewPdf } from "../services/lab/labReportPreview.js";
import {
  LAB_REPORT_IMAGES,
  getLabReportLayout,
  resetLabReportLayout,
  saveLabReportLayout,
} from "../services/lab/labReportSettings.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { removeSignatureBackground } from "../services/lab/signatureBackground.js";

const router = express.Router();
const BASE = "/lab-report-layout";
const gate = requireCapability([CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG]);
const actor = (req) => req.doctor?.doctor_id ?? null;

const run = (label, work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (e) {
    handleError(res, e, label);
  }
};

router.get(
  BASE,
  gate,
  run("Lab report layout", () => getLabReportLayout()),
);

router.put(
  BASE,
  gate,
  validate(labReportLayoutSchema),
  run("Save lab report layout", (req) => saveLabReportLayout(req.body, actor(req))),
);

router.delete(
  BASE,
  gate,
  run("Reset lab report layout", (req) => resetLabReportLayout(actor(req))),
);

router.get(
  `${BASE}/print-defaults`,
  gate,
  run("Lab print defaults", () => getPrintDefaults()),
);

router.put(
  `${BASE}/print-defaults`,
  gate,
  validate(labPrintSettingsSchema),
  run("Save lab print defaults", (req) => savePrintDefaults(req.body, actor(req))),
);

router.post(`${BASE}/preview.pdf`, gate, validate(labReportLayoutSchema), async (req, res) => {
  try {
    const pdf = await labReportPreviewPdf(req.body);
    res.set("Content-Type", "application/pdf");
    res.set("Content-Disposition", 'inline; filename="lab-report-preview.pdf"');
    res.set("Cache-Control", "no-store");
    res.send(pdf);
  } catch (e) {
    handleError(res, e, "Preview lab report");
  }
});

for (const [name, image] of Object.entries(LAB_REPORT_IMAGES)) {
  const path = `${BASE}/images/${name}`;
  router.get(
    path,
    gate,
    run("Lab report image", () => image.get({ fresh: true })),
  );
  router.put(
    path,
    gate,
    run("Save lab report image", (req) => image.set(req.body?.dataUri, actor(req))),
  );
  router.delete(
    path,
    gate,
    run("Reset lab report image", (req) => image.reset(actor(req))),
  );
  if (!name.startsWith("signature-")) continue;
  router.post(
    `${path}/remove-background`,
    gate,
    run("Remove signature background", async (req) => {
      const { dataUri } = await image.get({ fresh: true });
      return image.set(await removeSignatureBackground(dataUri), actor(req));
    }),
  );
}

export default router;
