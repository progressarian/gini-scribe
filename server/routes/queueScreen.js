import { Router } from "express";
import { handleError } from "../utils/errorHandler.js";
import { requireCapability } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { queuePlaceSchema, queueStageSchema } from "../schemas/index.js";
import { CAPABILITIES as CAP } from "../../shared/permissions.js";
import { isUuid } from "../../shared/crmReferralRules.js";
import { addClient, removeClient } from "../services/giniflow/eventHub.js";
import {
  QueueScreenError,
  getQueueManager,
  getQueueScreen,
  placeInQueue,
  resetQueueOrder,
  setQueueStage,
} from "../services/giniflow/chiefQueue.js";

const router = Router();

const canView = requireCapability(CAP.QUEUE_SCREEN_VIEW);
const canManage = requireCapability(CAP.QUEUE_SCREEN_MANAGE);

const actorOf = (req) => req.doctor?.doctor_id ?? null;

const respond = (label, work) => async (req, res) => {
  try {
    res.set("Cache-Control", "no-store");
    res.json(await work(req));
  } catch (e) {
    if (e instanceof QueueScreenError) return res.status(e.status).json({ error: e.message });
    handleError(res, e, label);
  }
};

const requireVisitId = (req, res, next) =>
  isUuid(req.params.id)
    ? next()
    : res.status(400).json({ error: "This patient link is not valid. Refresh the list." });

router.get(
  "/queue-screen",
  canView,
  respond("Queue screen", () => getQueueScreen()),
);

router.get("/queue-screen/events", canView, (req, res) => {
  try {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
      Connection: "keep-alive",
    });
    const client = addClient(res, {
      lastEventId: req.headers["last-event-id"] || req.query.lastEventId || null,
    });
    if (!client) {
      res.write(`event: full\ndata: {"reason":"too many open screens"}\n\n`);
      return res.end();
    }
    req.on("close", () => removeClient(client));
  } catch (e) {
    handleError(res, e, "Queue screen live events");
  }
});

router.get(
  "/queue-screen/manage",
  canManage,
  respond("Queue control", () => getQueueManager()),
);

router.patch(
  "/queue-screen/visits/:id/stage",
  canManage,
  requireVisitId,
  validate(queueStageSchema),
  respond("Queue control move", (req) =>
    setQueueStage(req.params.id, req.body.stage, actorOf(req)),
  ),
);

router.patch(
  "/queue-screen/visits/:id/place",
  canManage,
  requireVisitId,
  validate(queuePlaceSchema),
  respond("Queue control order", (req) =>
    placeInQueue(req.params.id, req.body.beforeVisitId, actorOf(req)),
  ),
);

router.delete(
  "/queue-screen/order",
  canManage,
  respond("Queue control reset", (req) => resetQueueOrder(actorOf(req))),
);

export default router;
