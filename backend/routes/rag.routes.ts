import { Router } from "express";
import { ask, deleteConversation, listConversations } from "../controllers/rag.controller.js";
import { protect } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/async-handler.js";

const router = Router();
router.use(protect);
router.post("/:projectId/rag/ask", asyncHandler(ask));
router.get("/:projectId/rag/conversations", asyncHandler(listConversations));
router.delete("/:projectId/rag/conversations/:conversationId", asyncHandler(deleteConversation));

export default router;
