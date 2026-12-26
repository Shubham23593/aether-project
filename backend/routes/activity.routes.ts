import path from "node:path";
import fs from "node:fs";
import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { protect } from "../middleware/auth.middleware.js";
import { env } from "../config/env.js";
import { asyncHandler } from "../utils/async-handler.js";
import { HttpError } from "../utils/http-error.js";
import {
  closeWorkspaceSession,
  createEditorPairingCode,
  exchangeEditorPairingCode,
  getProjectActivity,
  listMatchableProjects,
  recordActivityEvents,
  revokeWorkspaceSession,
  upsertWorkspaceSession
} from "../services/activity.service.js";

const router = Router();
const EXTENSION_FILE = path.resolve(process.cwd(), "../vscode-extension/aether-vscode-0.1.0.vsix");

// Public single-use pairing code exchange called by the VS Code URI handler.
router.post("/pair/exchange", asyncHandler(async (req: Request, res: Response) => {
  const result = z.object({ code: z.string().min(32).max(64) }).safeParse(req.body);
  if (!result.success) throw new HttpError(400, "Invalid pairing code");
  res.json({ success: true, data: await exchangeEditorPairingCode(result.data.code) });
}));

// Download the compiled VS Code extension (.vsix) for one-time install without F5.
router.get("/extension/download", (_req: Request, res: Response) => {
  if (!fs.existsSync(EXTENSION_FILE)) {
    throw new HttpError(404, "VS Code extension package is not built yet");
  }
  res.download(EXTENSION_FILE, "aether-vscode-0.1.0.vsix");
});

router.use(protect);

function user(req: Request) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  return req.userId;
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message || "Invalid activity request");
  return result.data;
}

function projectParam(req: Request) {
  return parse(z.string().regex(/^[a-f0-9]{24}$/i, "Invalid project ID"), req.params.projectId);
}

router.get("/workspaces", asyncHandler(async (req: Request, res: Response) => {
  const repo = parse(z.string().max(200).default(""), req.query.repo);
  res.json({ success: true, data: await listMatchableProjects(user(req), repo) });
}));

router.post("/:projectId/pair", asyncHandler(async (req: Request, res: Response) => {
  const projectId = projectParam(req);
  const { code, expiresAt } = await createEditorPairingCode(projectId, user(req));
  const apiUrl = `${req.protocol}://${req.get("host")}/api`;
  const params = new URLSearchParams({
    code,
    apiUrl,
    frontendUrl: env.FRONTEND_URL.replace(/\/$/, "")
  });
  res.status(201).json({
    success: true,
    data: {
      code,
      expiresAt,
      uri: `vscode://aether-local.aether-vscode/connect?${params.toString()}`
    }
  });
}));

router.get("/:projectId", asyncHandler(async (req: Request, res: Response) => {
  const query = parse(z.object({
    limit: z.coerce.number().int().min(1).max(100).optional(),
    eventType: z.enum(["created", "modified", "deleted", "renamed", "branch_changed"]).optional(),
    requirementId: z.string().regex(/^[a-f0-9]{24}$/i).optional(),
    file: z.string().max(120).optional()
  }), req.query);
  res.json({ success: true, data: await getProjectActivity(projectParam(req), user(req), query) });
}));

router.delete("/:projectId/sessions/:sessionId", asyncHandler(async (req: Request, res: Response) => {
  const sessionId = parse(z.string().regex(/^[a-f0-9]{24}$/i, "Invalid session ID"), req.params.sessionId);
  res.json({ success: true, data: await revokeWorkspaceSession(projectParam(req), user(req), sessionId) });
}));

router.post("/:projectId/session", asyncHandler(async (req: Request, res: Response) => {
  const body = parse(z.object({
    sessionKey: z.string().min(6).max(120),
    repoFullName: z.string().max(200).optional(),
    branch: z.string().max(255).optional(),
    editorVersion: z.string().max(40).optional(),
    extensionVersion: z.string().max(40).optional()
  }), req.body);
  res.json({ success: true, data: await upsertWorkspaceSession(projectParam(req), user(req), body) });
}));

router.post("/:projectId/session/disconnect", asyncHandler(async (req: Request, res: Response) => {
  const body = parse(z.object({
    sessionKey: z.string().min(6).max(120)
  }), req.body);
  res.json({ success: true, data: await closeWorkspaceSession(projectParam(req), user(req), body.sessionKey) });
}));

router.post("/:projectId/events", asyncHandler(async (req: Request, res: Response) => {
  const body = parse(z.object({
    sessionKey: z.string().min(6).max(120).optional(),
    repoFullName: z.string().max(200).optional(),
    branch: z.string().max(255).optional(),
    events: z.array(z.object({
      eventId: z.string().max(100).optional(),
      eventType: z.enum(["created", "modified", "deleted", "renamed", "branch_changed"]),
      filePath: z.string().min(1).max(500),
      previousPath: z.string().max(500).optional(),
      language: z.string().max(40).optional(),
      addedLines: z.number().int().min(0).max(100000).optional(),
      removedLines: z.number().int().min(0).max(100000).optional(),
      hunks: z.string().max(4000).optional(),
      changedSymbols: z.array(z.string().max(120)).max(20).optional(),
      occurredAt: z.string().max(60).optional()
    })).min(1).max(25)
  }), req.body);
  res.status(201).json({ success: true, data: await recordActivityEvents(projectParam(req), user(req), body) });
}));

export default router;
