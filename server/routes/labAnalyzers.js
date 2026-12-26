import express from "express";
import { requireCapability } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { handleError } from "../utils/errorHandler.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import {
  labActiveSchema,
  labAnalyzerCodeImportSchema,
  labAnalyzerCodeSaveSchema,
  labAnalyzerIgnoreSchema,
  labAnalyzerModelSaveSchema,
  labAnalyzerSaveSchema,
  labBridgeSaveSchema,
  labMachineOrderSchema,
  labTestMachinesSchema,
} from "../schemas/labBridge.js";
import {
  createBridge,
  issueBridgeKey,
  listBridges,
  revokeBridgeKey,
  setBridgeActive,
  updateBridge,
} from "../services/labBridge/admin/bridges.js";
import {
  ignoreCodes,
  listIgnoredCodes,
  unignoreCode,
} from "../services/labBridge/admin/ignored.js";
import {
  createAnalyzer,
  listAnalyzers,
  setAnalyzerActive,
  updateAnalyzer,
} from "../services/labBridge/admin/analyzers.js";
import {
  createModel,
  knownDrivers,
  listModels,
  updateModel,
} from "../services/labBridge/admin/models.js";
import {
  codeCoverage,
  createCode,
  exportCodes,
  importStatus,
  listCodes,
  planImport,
  retireCode,
  searchCatalogTests,
  startImport,
  updateCode,
} from "../services/labBridge/admin/codes.js";
import { getMachineOrder, saveMachineOrder } from "../services/lab/labMachineOrder.js";
import { listTestMachines, setTestMachines } from "../services/labBridge/machines.js";
import { parseCodesCsv } from "../services/labBridge/admin/codesCsv.js";
import { httpError } from "../services/billing/transaction.js";

const router = express.Router();
const gate = requireCapability([CAP.ADMIN, CAP.LAB_ANALYZER_CONFIG]);
const actor = (req) => req.doctor?.doctor_id ?? null;
const BASE = "/lab-analyzers";
const ID = "([0-9]+)";
const UUID = "([0-9a-fA-F-]{36})";

const route = (label, work) => async (req, res) => {
  try {
    res.json(await work(req, res));
  } catch (e) {
    handleError(res, e, label);
  }
};

const id = (req) => Number(req.params.id);

const emptyPlan = {
  summary: { new: 0, changed: 0, unchanged: 0, unmatched: 0, duplicate: 0 },
  rows: [],
  notInFile: [],
};

router.get(
  `${BASE}/overview`,
  gate,
  route("Analyzer setup", async () => {
    const [bridges, models, analyzers, drivers] = await Promise.all([
      listBridges(),
      listModels(),
      listAnalyzers(),
      knownDrivers(),
    ]);
    return { bridges, models, analyzers, drivers };
  }),
);

router.get(
  `${BASE}/machine-order`,
  gate,
  route("Lab machine order", () => getMachineOrder()),
);
router.put(
  `${BASE}/machine-order`,
  gate,
  validate(labMachineOrderSchema),
  route("Save lab machine order", (req) => saveMachineOrder(req.body.modelIds, actor(req))),
);

router.post(
  `${BASE}/bridges`,
  gate,
  validate(labBridgeSaveSchema),
  route("Bridge create", (req) => createBridge(req.body, actor(req))),
);
router.put(
  `${BASE}/bridges/:id${ID}`,
  gate,
  validate(labBridgeSaveSchema),
  route("Bridge update", (req) => updateBridge(id(req), req.body, actor(req))),
);
router.post(
  `${BASE}/bridges/:id${ID}/active`,
  gate,
  validate(labActiveSchema),
  route("Bridge on/off", (req) => setBridgeActive(id(req), req.body, actor(req))),
);
router.post(
  `${BASE}/bridges/:id${ID}/key`,
  gate,
  route("Bridge key", (req, res) => {
    res.set("Cache-Control", "no-store");
    return issueBridgeKey(id(req), actor(req));
  }),
);
router.post(
  `${BASE}/bridges/:id${ID}/revoke`,
  gate,
  route("Bridge key revoke", (req) => revokeBridgeKey(id(req), actor(req))),
);

router.post(
  `${BASE}/models`,
  gate,
  validate(labAnalyzerModelSaveSchema),
  route("Analyzer model create", (req) => {
    if (!req.body.code) throw httpError(400, "Enter a model code");
    return createModel(req.body, actor(req));
  }),
);
router.put(
  `${BASE}/models/:id${ID}`,
  gate,
  validate(labAnalyzerModelSaveSchema),
  route("Analyzer model update", (req) => updateModel(id(req), req.body, actor(req))),
);

router.post(
  `${BASE}/analyzers`,
  gate,
  validate(labAnalyzerSaveSchema),
  route("Analyzer create", (req) => createAnalyzer(req.body, actor(req))),
);
router.put(
  `${BASE}/analyzers/:id${ID}`,
  gate,
  validate(labAnalyzerSaveSchema),
  route("Analyzer update", (req) => updateAnalyzer(id(req), req.body, actor(req))),
);
router.post(
  `${BASE}/analyzers/:id${ID}/active`,
  gate,
  validate(labActiveSchema),
  route("Analyzer on/off", (req) => setAnalyzerActive(id(req), req.body, actor(req))),
);

router.get(
  `${BASE}/tests`,
  gate,
  route("Analyzer test search", (req) => searchCatalogTests(req.query.q)),
);
router.get(
  `${BASE}/coverage`,
  gate,
  route("Analyzer code coverage", () => codeCoverage()),
);

router.get(
  `${BASE}/test-machines`,
  gate,
  route("Test machines", () => listTestMachines()),
);
router.put(
  `${BASE}/test-machines/:testId${UUID}`,
  gate,
  validate(labTestMachinesSchema),
  route("Test machines update", (req) =>
    setTestMachines(req.params.testId, req.body.modelIds, actor(req)),
  ),
);

router.get(
  `${BASE}/models/:id${ID}/codes`,
  gate,
  route("Analyzer codes", (req) => listCodes(id(req), { includeRetired: req.query.all === "1" })),
);
router.post(
  `${BASE}/models/:id${ID}/codes`,
  gate,
  validate(labAnalyzerCodeSaveSchema),
  route("Analyzer code create", (req) => createCode(id(req), req.body, actor(req))),
);
router.put(
  `${BASE}/codes/:id${ID}`,
  gate,
  validate(labAnalyzerCodeSaveSchema),
  route("Analyzer code update", (req) => updateCode(id(req), req.body, actor(req))),
);
router.post(
  `${BASE}/codes/:id${ID}/retire`,
  gate,
  route("Analyzer code retire", (req) => retireCode(id(req), actor(req))),
);

router.get(
  `${BASE}/models/:id${ID}/ignored`,
  gate,
  route("Ignored analyzer codes", (req) => listIgnoredCodes(id(req))),
);
router.post(
  `${BASE}/models/:id${ID}/ignored`,
  gate,
  validate(labAnalyzerIgnoreSchema),
  route("Ignore analyzer codes", (req) => ignoreCodes(id(req), req.body, actor(req))),
);
router.delete(
  `${BASE}/ignored/:id${ID}`,
  gate,
  route("Stop ignoring analyzer code", (req) => unignoreCode(id(req), actor(req))),
);

router.post(
  `${BASE}/models/:id${ID}/codes/import`,
  gate,
  validate(labAnalyzerCodeImportSchema),
  route("Analyzer code import", async (req) => {
    const { problems, rows } = parseCodesCsv(req.body.csv);
    if (req.body.dryRun) {
      return { problems, ...(rows.length ? await planImport(id(req), rows) : emptyPlan) };
    }
    if (problems.length) {
      throw httpError(400, "Fix the problems the preview lists, then import again");
    }
    return startImport(id(req), rows, actor(req));
  }),
);
router.get(
  `${BASE}/imports/:jobId([0-9]+)`,
  gate,
  route("Analyzer code import status", (req) => importStatus(req.params.jobId)),
);

router.get(`${BASE}/models/:id${ID}/codes.csv`, gate, async (req, res) => {
  try {
    const csv = await exportCodes(id(req));
    res.set("Content-Type", "text/csv; charset=utf-8");
    res.set("Content-Disposition", `attachment; filename="analyzer-codes-${id(req)}.csv"`);
    res.send(csv);
  } catch (e) {
    handleError(res, e, "Analyzer code export");
  }
});

export default router;
