import express from "express";
import { requireBridge } from "../middleware/bridgeAuth.js";
import { validate } from "../middleware/validate.js";
import { handleError } from "../utils/errorHandler.js";
import {
  labBridgeHeartbeatSchema,
  labBridgeOrderSentSchema,
  labBridgeResultsSchema,
} from "../schemas/labBridge.js";
import { bridgeConfig } from "../services/labBridge/config.js";
import { orderForAccession, ordersSince } from "../services/labBridge/orders.js";
import { recordSend, waitForOrders } from "../services/labBridge/orderSends.js";
import { acceptResults } from "../services/labBridge/intake.js";
import { recordHeartbeat } from "../services/labBridge/heartbeat.js";

const router = express.Router();
const BRIDGE = "/lab-bridge";
const MAX_WAIT_S = 25;

router.use(BRIDGE, requireBridge);

router.get(`${BRIDGE}/config`, async (req, res) => {
  try {
    res.json(await bridgeConfig(req.bridge.id));
  } catch (e) {
    handleError(res, e, "Lab bridge config");
  }
});

router.get(`${BRIDGE}/orders/:accession`, async (req, res) => {
  const analyzerId = Number(req.query.analyzer);
  if (!Number.isInteger(analyzerId) || analyzerId <= 0) {
    return res.status(400).json({ error: "Say which analyzer is asking (?analyzer=<id>)" });
  }
  try {
    res.json(await orderForAccession(req.bridge.id, analyzerId, req.params.accession.trim()));
  } catch (e) {
    handleError(res, e, "Lab bridge order lookup");
  }
});

router.get(`${BRIDGE}/orders`, async (req, res) => {
  try {
    res.json(await ordersSince(req.bridge.id, req.query.since || null));
  } catch (e) {
    handleError(res, e, "Lab bridge order cache");
  }
});

router.get(`${BRIDGE}/print-orders`, async (req, res) => {
  const gone = new AbortController();
  res.on("close", () => gone.abort());
  const waitS = Math.min(Math.max(Number(req.query.wait) || 0, 0), MAX_WAIT_S);
  try {
    res.json(await waitForOrders(req.bridge.id, { waitMs: waitS * 1000, signal: gone.signal }));
  } catch (e) {
    handleError(res, e, "Lab bridge print orders");
  }
});

router.post(
  `${BRIDGE}/print-orders/:id([0-9]+)`,
  validate(labBridgeOrderSentSchema),
  async (req, res) => {
    try {
      res.json(await recordSend(req.bridge.id, Number(req.params.id), req.body));
    } catch (e) {
      handleError(res, e, "Lab bridge order sent");
    }
  },
);

router.post(`${BRIDGE}/results`, validate(labBridgeResultsSchema), async (req, res) => {
  try {
    res.status(202).json(await acceptResults(req.bridge.id, req.body));
  } catch (e) {
    handleError(res, e, "Lab bridge results");
  }
});

router.post(`${BRIDGE}/heartbeat`, validate(labBridgeHeartbeatSchema), async (req, res) => {
  try {
    res.json(await recordHeartbeat(req.bridge.id, req.body));
  } catch (e) {
    handleError(res, e, "Lab bridge heartbeat");
  }
});

export default router;
