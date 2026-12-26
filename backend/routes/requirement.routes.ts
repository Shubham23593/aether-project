import { Router } from "express";
import { protect } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/async-handler.js";
import {
  bulk,
  clarify,
  createBaseline,
  createManual,
  exportRequirements,
  extract,
  getOne,
  graph,
  graphStatus,
  history,
  list,
  listBaselines,
  merge,
  restore,
  review,
  saveAcceptanceCriteria,
  split,
  suggestCriteria,
  syncGraph,
  validation
} from "../controllers/requirement.controller.js";

const router = Router();
router.use(protect);
router.post("/:projectId/requirements/extract", asyncHandler(extract));
router.post("/:projectId/requirements/clarify", asyncHandler(clarify));
router.post("/:projectId/requirements/manual", asyncHandler(createManual));
router.post("/:projectId/requirements/bulk", asyncHandler(bulk));
router.post("/:projectId/requirements/merge", asyncHandler(merge));
router.get("/:projectId/requirements/export", asyncHandler(exportRequirements));
router.get("/:projectId/requirements/baselines", asyncHandler(listBaselines));
router.post("/:projectId/requirements/baselines", asyncHandler(createBaseline));
router.get("/:projectId/requirements/validation", asyncHandler(validation));
router.get("/:projectId/requirements/graph", asyncHandler(graph));
router.get("/:projectId/requirements/graph/status", asyncHandler(graphStatus));
router.post("/:projectId/requirements/graph/sync", asyncHandler(syncGraph));
router.get("/:projectId/requirements/:requirementId/history", asyncHandler(history));
router.post("/:projectId/requirements/:requirementId/restore", asyncHandler(restore));
router.post("/:projectId/requirements/:requirementId/split", asyncHandler(split));
router.post("/:projectId/requirements/:requirementId/acceptance-criteria/suggest", asyncHandler(suggestCriteria));
router.patch("/:projectId/requirements/:requirementId/acceptance-criteria", asyncHandler(saveAcceptanceCriteria));
router.get("/:projectId/requirements", asyncHandler(list));
router.get("/:projectId/requirements/:requirementId", asyncHandler(getOne));
router.patch("/:projectId/requirements/:requirementId", asyncHandler(review));

export default router;
