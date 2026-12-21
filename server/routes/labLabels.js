import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import {
  labLabelAssignSchema,
  labLabelPrintSchema,
  labLabelSettingsPreviewSchema,
  labLabelSettingsSchema,
  labReportSampleTypesSchema,
  labSampleTypeActiveSchema,
  labSampleTypeCreateSchema,
  labSampleTypeUpdateSchema,
  labTestMachineAssignSchema,
} from "../schemas/index.js";
import { inTransaction } from "../services/billing/transaction.js";
import { readLabelSettings, updateLabelSettings } from "../services/labLabels/settings.js";
import {
  createSampleType,
  listSampleTypes,
  setSampleTypeActive,
  updateSampleType,
} from "../services/labLabels/sampleTypes.js";
import {
  listReportSampleTypes,
  listTestSampleTypes,
  setReportSampleTypes,
  setTestSampleTypes,
} from "../services/labLabels/reportSampleTypes.js";
import {
  assignTestMachine,
  assignTestToSampleType,
  labelSheetData,
  prepareSamples,
  recordPrint,
} from "../services/labLabels/samples.js";
import { queuePrintedOrders } from "../services/labBridge/orderSends.js";
import { previewSheet, renderLabelPdf } from "../services/labLabels/labelPdf.js";

const router = express.Router();
const configGate = requireCapability([CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG]);
const collectGate = requireCapability(CAP.GINIFLOW_STATION_LAB_COLLECT);
const actor = (req) => req.doctor?.doctor_id ?? null;
const UUID = "([0-9a-fA-F-]{36})";
const NUMBER = "([0-9]+)";
const CASE_NO = "([0-9A-Za-z_-]{1,40})";

const route = (label, work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (e) {
    handleError(res, e, label);
  }
};

const sendPdf = (res, pdf, fileName) => {
  res.set("Content-Type", "application/pdf");
  res.set("Content-Disposition", `inline; filename="${fileName}"`);
  res.set("Cache-Control", "no-store");
  res.send(pdf);
};

router.get(
  "/lab-labels/settings",
  configGate,
  route("Label settings", () => readLabelSettings()),
);

router.put(
  "/lab-labels/settings",
  configGate,
  validate(labLabelSettingsSchema),
  route("Label settings update", (req) => updateLabelSettings(req.body, actor(req))),
);

router.post(
  "/lab-labels/preview.pdf",
  configGate,
  validate(labLabelSettingsPreviewSchema),
  async (req, res) => {
    try {
      const sheet = previewSheet(req.body);
      const pdf = await renderLabelPdf({
        settings: req.body,
        sheet,
        copiesById: new Map(sheet.samples.map((sample) => [sample.id, 1])),
      });
      sendPdf(res, pdf, "label-preview.pdf");
    } catch (e) {
      handleError(res, e, "Label preview");
    }
  },
);

router.get(
  "/lab-labels/sample-types",
  configGate,
  route("Sample types", (req) => listSampleTypes({ includeInactive: req.query.all === "1" })),
);

router.post(
  "/lab-labels/sample-types",
  configGate,
  validate(labSampleTypeCreateSchema),
  route("Sample type create", (req) => createSampleType(req.body, actor(req))),
);

router.put(
  `/lab-labels/sample-types/:id${NUMBER}`,
  configGate,
  validate(labSampleTypeUpdateSchema),
  route("Sample type update", (req) =>
    updateSampleType(Number(req.params.id), req.body, actor(req)),
  ),
);

router.post(
  `/lab-labels/sample-types/:id${NUMBER}/active`,
  configGate,
  validate(labSampleTypeActiveSchema),
  route("Sample type on/off", (req) =>
    setSampleTypeActive(Number(req.params.id), req.body, actor(req)),
  ),
);

router.get(
  "/lab-labels/report-sample-types",
  configGate,
  route("Report sample types", () => listReportSampleTypes()),
);

router.put(
  `/lab-labels/report-sample-types/:reportId${NUMBER}`,
  configGate,
  validate(labReportSampleTypesSchema),
  route("Report sample types update", (req) =>
    setReportSampleTypes(req.params.reportId, req.body.sampleTypeIds, actor(req)),
  ),
);

router.get(
  "/lab-labels/test-sample-types",
  configGate,
  route("Test sample types", () => listTestSampleTypes()),
);

router.put(
  `/lab-labels/test-sample-types/:testId${UUID}`,
  configGate,
  validate(labReportSampleTypesSchema),
  route("Test sample types update", (req) =>
    setTestSampleTypes(req.params.testId, req.body.sampleTypeIds, actor(req)),
  ),
);

const caseRef = (req) => ({ kind: "case", caseNo: req.params.caseNo });
const orderRef = (req) => ({ kind: "order", orderId: req.params.orderId });

router.post(
  `/giniflow/stations/lab/labels/case/:caseNo${CASE_NO}/prepare`,
  collectGate,
  route("Sample labels", (req) => prepareSamples(caseRef(req), actor(req))),
);

router.post(
  `/giniflow/stations/lab/labels/order/:orderId${UUID}/prepare`,
  collectGate,
  route("Sample labels", (req) => prepareSamples(orderRef(req), actor(req))),
);

router.post(
  `/giniflow/stations/lab/labels/case/:caseNo${CASE_NO}/assign`,
  collectGate,
  validate(labLabelAssignSchema),
  route("Sample label assign", (req) => assignTestToSampleType(caseRef(req), req.body, actor(req))),
);

router.post(
  `/giniflow/stations/lab/labels/order/:orderId${UUID}/assign`,
  collectGate,
  validate(labLabelAssignSchema),
  route("Sample label assign", (req) =>
    assignTestToSampleType(orderRef(req), req.body, actor(req)),
  ),
);

router.post(
  `/giniflow/stations/lab/labels/case/:caseNo${CASE_NO}/machine`,
  collectGate,
  validate(labTestMachineAssignSchema),
  route("Test machine assign", (req) => assignTestMachine(caseRef(req), req.body, actor(req))),
);

router.post(
  `/giniflow/stations/lab/labels/order/:orderId${UUID}/machine`,
  collectGate,
  validate(labTestMachineAssignSchema),
  route("Test machine assign", (req) => assignTestMachine(orderRef(req), req.body, actor(req))),
);

router.post(
  "/giniflow/stations/lab/labels/print",
  collectGate,
  validate(labLabelPrintSchema),
  async (req, res) => {
    try {
      const { pdf, caseNo, sampleIds } = await inTransaction(async (client) => {
        const printed = await recordPrint(req.body, actor(req), client);
        const settings = await readLabelSettings(client);
        const sheet = await labelSheetData(printed.sampleIds, client);
        const copiesById = new Map(req.body.samples.map((sample) => [sample.id, sample.copies]));
        return {
          caseNo: printed.caseNo,
          sampleIds: printed.sampleIds,
          pdf: await renderLabelPdf({ settings, sheet, copiesById }),
        };
      });
      await queuePrintedOrders(sampleIds, actor(req));
      sendPdf(res, pdf, `labels-${caseNo}.pdf`);
    } catch (e) {
      handleError(res, e, "Sample label print");
    }
  },
);

export default router;
