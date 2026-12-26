import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { protect } from "../middleware/auth.middleware.js";
import { createRateLimiter } from "../middleware/security.middleware.js";
import { asyncHandler } from "../utils/async-handler.js";
import { HttpError } from "../utils/http-error.js";
import { MCP_CLIENT_TYPES, MCP_SCOPES } from "../models/Mcp.js";
import {
  claimPairingChallenge,
  closeAgentSession,
  confirmPairingByHuman,
  createConnectionDraft,
  getPairingByCodeForHuman,
  initPairingChallenge,
  listConnectionsForProject,
  protectMcp,
  revokeConnection,
  upsertAgentSession
} from "../services/mcp-auth.service.js";
import {
  approveTaskByHuman,
  associateVsCodeSession,
  createOrGetTaskRequest,
  getActivityForProject,
  getTaskDetailForHuman,
  listTasksForProject,
  reviseTaskDraft,
  transitionTaskByHuman
} from "../services/mcp-context.service.js";
import { executeMcpTool, MCP_TOOL_NAMES, type McpToolName } from "../services/mcp-tools.service.js";

function param(req: Request, key: string): string {
  const val = req.params[key];
  if (typeof val !== "string" || !val) throw new HttpError(400, `Invalid ${key}`);
  return val;
}

// ============================================================
// 1. Agent-facing router mounted at /api/mcp (NO normal JWT!)
// ============================================================
export const mcpAgentRouter = Router();

const pairLimiter = createRateLimiter({ windowMs: 15 * 60_000, max: 30, label: "mcp_pair" });
const mcpToolLimiter = createRateLimiter({
  windowMs: 60_000,
  max: env.MCP_RATE_LIMIT_PER_MIN,
  label: "mcp_tools"
});

mcpAgentRouter.post("/pair/init", pairLimiter, asyncHandler(async (req: Request, res: Response) => {
  const parsed = z.object({
    projectId: z.string().regex(/^[a-f0-9]{24}$/i),
    name: z.string().trim().min(1).max(80),
    profileName: z.string().trim().max(80).optional(),
    clientType: z.enum(MCP_CLIENT_TYPES).default("antigravity"),
    clientLabel: z.string().trim().max(120).optional(),
    scope: z.enum(MCP_SCOPES).optional()
  }).safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message || "Invalid pairing request");
  res.status(201).json({ success: true, data: await initPairingChallenge(parsed.data) });
}));

mcpAgentRouter.post("/pair/claim", pairLimiter, asyncHandler(async (req: Request, res: Response) => {
  const parsed = z.object({
    pairingId: z.string().trim().min(6).max(80),
    pollSecret: z.string().trim().min(20).max(120)
  }).safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Invalid pairing claim");
  const result = await claimPairingChallenge(parsed.data.pairingId, parsed.data.pollSecret);
  res.json({ success: true, data: result });
}));

mcpAgentRouter.use(protectMcp);
mcpAgentRouter.use(mcpToolLimiter);

mcpAgentRouter.post("/session/heartbeat", asyncHandler(async (req: Request, res: Response) => {
  const auth = req.mcpAuth!;
  const body = z.object({
    sessionId: z.string().max(80).optional(),
    clientLabel: z.string().max(120).optional()
  }).safeParse(req.body || {});
  const session = await upsertAgentSession(auth, body.success ? body.data.sessionId : undefined, body.success ? body.data.clientLabel : undefined);
  res.json({
    success: true,
    data: {
      sessionId: session?.sessionId,
      connectionId: auth.connectionId,
      projectId: auth.projectId,
      scope: auth.scope,
      expiresAt: auth.expiresAt.toISOString()
    }
  });
}));

mcpAgentRouter.post("/session/close", asyncHandler(async (req: Request, res: Response) => {
  const body = z.object({ sessionId: z.string().max(80) }).safeParse(req.body || {});
  if (body.success) await closeAgentSession(req.mcpAuth!, body.data.sessionId);
  res.json({ success: true });
}));

mcpAgentRouter.post("/tools/:toolName", asyncHandler(async (req: Request, res: Response) => {
  const toolName = param(req, "toolName");
  if (!MCP_TOOL_NAMES.includes(toolName as McpToolName)) {
    throw new HttpError(404, "Unknown MCP tool");
  }
  const sessionId = typeof req.headers["x-aether-session-id"] === "string"
    ? req.headers["x-aether-session-id"]
    : undefined;
  const clientLabel = typeof req.headers["x-aether-client-label"] === "string"
    ? req.headers["x-aether-client-label"]
    : undefined;
  const result = await executeMcpTool(req.mcpAuth!, toolName as McpToolName, req.body?.arguments ?? req.body ?? {}, sessionId, clientLabel);
  res.status(result.ok ? 200 : result.code === "INVALID_INPUT" ? 400 : result.code === "NOT_FOUND" ? 404 : result.code === "ACCESS_REVOKED" ? 403 : 200)
    .json({ success: result.ok, data: result });
}));

// ============================================================
// 2. Human-only web router mounted at /api/projects (JWT ONLY)
// ============================================================
export const mcpProjectRouter = Router();
mcpProjectRouter.use(protect);

function requireHuman(req: Request): string {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  return req.userId;
}

mcpProjectRouter.get("/:projectId/mcp/connections", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await listConnectionsForProject(param(req, "projectId"), requireHuman(req)) });
}));

mcpProjectRouter.post("/:projectId/mcp/connections", asyncHandler(async (req, res) => {
  const body = z.object({
    name: z.string().trim().min(1).max(80),
    profileName: z.string().trim().max(80).optional(),
    clientType: z.enum(MCP_CLIENT_TYPES).default("antigravity"),
    scope: z.enum(MCP_SCOPES).default("requirements_and_code")
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message || "Invalid connection settings");
  res.status(201).json({ success: true, data: await createConnectionDraft(param(req, "projectId"), requireHuman(req), body.data) });
}));

mcpProjectRouter.delete("/:projectId/mcp/connections/:connectionId", asyncHandler(async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason : "Revoked by user";
  res.json({
    success: true,
    data: await revokeConnection(param(req, "projectId"), requireHuman(req), param(req, "connectionId"), reason)
  });
}));

mcpProjectRouter.get("/:projectId/mcp/pair/:userCode", asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await getPairingByCodeForHuman(param(req, "projectId"), requireHuman(req), param(req, "userCode"))
  });
}));

mcpProjectRouter.post("/:projectId/mcp/pair/:userCode/confirm", asyncHandler(async (req, res) => {
  const body = z.object({
    decision: z.enum(["approve", "reject"]),
    scope: z.enum(MCP_SCOPES).optional(),
    name: z.string().trim().max(80).optional()
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Invalid pairing decision");
  res.json({
    success: true,
    data: await confirmPairingByHuman(
      param(req, "projectId"),
      requireHuman(req),
      param(req, "userCode"),
      body.data.decision,
      { scope: body.data.scope, name: body.data.name }
    )
  });
}));

mcpProjectRouter.get("/:projectId/mcp/tasks", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await listTasksForProject(param(req, "projectId"), requireHuman(req)) });
}));

mcpProjectRouter.post("/:projectId/mcp/tasks", asyncHandler(async (req, res) => {
  const body = z.object({
    connectionId: z.string().regex(/^[a-f0-9]{24}$/i),
    task: z.string().trim().min(3).max(1000),
    requirementHints: z.array(z.string().trim().min(1).max(60)).max(15).optional(),
    scope: z.enum(MCP_SCOPES).optional()
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message || "Invalid task details");
  const result = await createOrGetTaskRequest({
    projectId: param(req, "projectId"),
    connectionId: body.data.connectionId,
    userId: requireHuman(req),
    initiatedBy: "web",
    task: body.data.task,
    requirementHints: body.data.requirementHints,
    scope: body.data.scope
  });
  res.status(201).json({ success: true, data: result });
}));

mcpProjectRouter.get("/:projectId/mcp/tasks/:taskId", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getTaskDetailForHuman(param(req, "projectId"), requireHuman(req), param(req, "taskId")) });
}));

mcpProjectRouter.patch("/:projectId/mcp/tasks/:taskId", asyncHandler(async (req, res) => {
  const body = z.object({
    task: z.string().trim().min(3).max(1000).optional(),
    scope: z.enum(MCP_SCOPES).optional(),
    excludedKeys: z.array(z.string().max(200)).max(200).optional(),
    requirementHints: z.array(z.string().max(60)).max(15).optional()
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message || "Invalid task revision");
  res.json({
    success: true,
    data: await reviseTaskDraft(param(req, "projectId"), requireHuman(req), param(req, "taskId"), body.data)
  });
}));

mcpProjectRouter.post("/:projectId/mcp/tasks/:taskId/rebuild", asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await reviseTaskDraft(param(req, "projectId"), requireHuman(req), param(req, "taskId"), { rebuild: true })
  });
}));

mcpProjectRouter.post("/:projectId/mcp/tasks/:taskId/approve", asyncHandler(async (req, res) => {
  const body = z.object({ expectedReviewVersion: z.number().int().min(1) }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Provide expectedReviewVersion");
  res.json({
    success: true,
    data: await approveTaskByHuman(param(req, "projectId"), requireHuman(req), param(req, "taskId"), body.data.expectedReviewVersion)
  });
}));

mcpProjectRouter.post("/:projectId/mcp/tasks/:taskId/reject", asyncHandler(async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
  res.json({
    success: true,
    data: await transitionTaskByHuman(param(req, "projectId"), requireHuman(req), param(req, "taskId"), "rejected", reason)
  });
}));

mcpProjectRouter.post("/:projectId/mcp/tasks/:taskId/cancel", asyncHandler(async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason : "";
  res.json({
    success: true,
    data: await transitionTaskByHuman(param(req, "projectId"), requireHuman(req), param(req, "taskId"), "cancelled", reason)
  });
}));

mcpProjectRouter.post("/:projectId/mcp/tasks/:taskId/link-vscode", asyncHandler(async (req, res) => {
  const body = z.object({ sessionKey: z.string().trim().min(1).max(120) }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Provide a valid VS Code session key");
  res.json({
    success: true,
    data: await associateVsCodeSession(param(req, "projectId"), requireHuman(req), param(req, "taskId"), body.data.sessionKey)
  });
}));

mcpProjectRouter.get("/:projectId/mcp/activity", asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getActivityForProject(param(req, "projectId"), requireHuman(req)) });
}));
