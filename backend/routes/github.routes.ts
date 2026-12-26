import { Router } from "express";
import type { Request, Response } from "express";
import { z } from "zod";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { protect } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/async-handler.js";
import { HttpError } from "../utils/http-error.js";
import { env } from "../config/env.js";
import { WebhookDelivery } from "../models/BackgroundJob.js";
import { GitHubConnection, GitHubInstallation } from "../models/GitHub.js";
import { enqueueJob } from "../services/job.service.js";
import { logger } from "../utils/logger.js";
import {
  addManualCodeTrace,
  codebaseFiles,
  codebaseGraph,
  codebaseHistory,
  codebaseRevision,
  codebaseStatus,
  codebaseSymbols,
  removeCodeTrace,
  reviewCodeTrace,
  startCodebaseAnalysis,
  suggestCodeTraces
} from "../services/codebase.service.js";
import { beginGitHub, finishInstall, registerInstallation, findReturnProject, listRepositories,
  listBranches, connectRepository, getConnection, disconnectRepository, githubError } from "../services/github.service.js";

const router = Router();
const cookieName = "aether_github_flow";
const cookieOptions = {
  httpOnly: true, secure: process.env.NODE_ENV === "production",
  sameSite: process.env.NODE_ENV === "production" ? "none" as const : "lax" as const,
  path: "/api/github"
};
function browserNonce(req: Request) {
  const cookie = (req.headers.cookie || "").split(";").map((part) => part.trim())
    .find((part) => part.startsWith(cookieName + "="));
  return cookie?.slice(cookieName.length + 1) || "";
}
const positiveId = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const pageSchema = z.coerce.number().int().min(1).max(10000);
const name = z.string().min(1).max(100).regex(/^[a-zA-Z0-9_.-]+$/);
const branch = z.string().min(1).max(255).refine((value) => !/[\x00-\x1f\x7f]/.test(value));
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "Invalid GitHub request");
  return result.data;
}
function user(req: Request) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  return req.userId;
}
function param(req: Request, key: string) {
  return parse(z.string(), req.params[key]);
}
function safe(handler: (req: Request, res: Response) => Promise<unknown>) {
  return asyncHandler(async (req, res) => {
    try { return await handler(req, res); } catch (error) { githubError(error); }
  });
}
function redirect(res: Response, projectId: string | null, result: string) {
  const base = env.FRONTEND_URL.replace(/\/$/, "");
  const path = projectId ? "/projects/" + projectId : "/dashboard";
  res.redirect(base + path + "?github=" + result);
}

router.get("/install/callback", asyncHandler(async (req, res) => {
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const nonce = browserNonce(req);
  const projectId = await findReturnProject(state, nonce);
  try {
    if (req.query.error || !req.query.installation_id) {
      await finishInstall(state, "", nonce);
      return;
    }
    const oauthCode = typeof req.query.code === "string" ? req.query.code : undefined;
    const result = await finishInstall(state, parse(z.string(), req.query.installation_id), nonce, oauthCode);
    res.clearCookie(cookieName, cookieOptions);
    redirect(res, result.projectId, result.status);
  } catch (error) {
    if (projectId) res.clearCookie(cookieName, cookieOptions);
    const invalid = error instanceof HttpError && error.message.includes("Invalid installation")
      || typeof error === "object" && error !== null && "status" in error && error.status === 404;
    const permissions = error instanceof HttpError && error.message.includes("Contents");
    redirect(res, projectId, !projectId ? "expired" : req.query.error || !req.query.installation_id
      ? "cancelled" : permissions ? "permissions" : invalid ? "invalid" : "failed");
  }
}));

// Authenticated GitHub webhook receiver with raw-body HMAC signature verification & delivery dedupe.
router.post("/webhooks", asyncHandler(async (req: Request, res: Response) => {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret) {
    throw new HttpError(503, "GitHub webhook secret is not configured");
  }
  const signature = String(req.headers["x-hub-signature-256"] || "");
  const deliveryId = String(req.headers["x-github-delivery"] || "");
  const event = String(req.headers["x-github-event"] || "");
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!signature.startsWith("sha256=") || !deliveryId || !event || !rawBody) {
    throw new HttpError(401, "Missing webhook signature or delivery headers");
  }
  const expected = `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    throw new HttpError(401, "Invalid webhook signature");
  }

  const dup = await WebhookDelivery.findOne({ deliveryId }).lean();
  if (dup) {
    res.status(200).json({ success: true, duplicate: true });
    return;
  }

  const payload = (req.body || {}) as Record<string, any>;
  const repositoryId = typeof payload.repository?.id === "number" ? payload.repository.id : null;
  const installationId = typeof payload.installation?.id === "number" ? payload.installation.id : null;
  const branch = typeof payload.ref === "string" && payload.ref.startsWith("refs/heads/")
    ? payload.ref.slice("refs/heads/".length)
    : "";
  const commitSha = typeof payload.after === "string" ? payload.after : "";

  await WebhookDelivery.create({
    deliveryId,
    event,
    repositoryId,
    installationId,
    branch,
    commitSha,
    status: "accepted"
  });

  if (event === "push" && repositoryId && branch) {
    const connections = await GitHubConnection.find({
      repositoryId,
      selectedBranch: branch,
      accessStatus: { $ne: "revoked" }
    }).lean();
    for (const conn of connections) {
      await enqueueJob({
        projectId: String(conn.projectId),
        userId: String(conn.installationUserId),
        type: "codebase_analysis",
        payload: { commitSha, branch, trigger: "webhook" },
        dedupeKey: `analysis:${conn.projectId}`
      });
    }
    await WebhookDelivery.updateOne({ deliveryId }, { $set: { status: "processed", processedAt: new Date() } });
  } else if (event === "installation" && installationId && (payload.action === "deleted" || payload.action === "suspend")) {
    await GitHubConnection.updateMany({ installationId }, { $set: { accessStatus: "revoked" } });
    if (payload.action === "deleted") {
      await GitHubInstallation.deleteMany({ installationId });
    }
    await WebhookDelivery.updateOne({ deliveryId }, { $set: { status: "processed", processedAt: new Date() } });
  } else if (event === "installation" && installationId && payload.action === "unsuspend") {
    await GitHubConnection.updateMany({ installationId }, { $set: { accessStatus: "active" } });
    await WebhookDelivery.updateOne({ deliveryId }, { $set: { status: "processed", processedAt: new Date() } });
  } else if (event === "installation_repositories" && installationId) {
    const removed = Array.isArray(payload.repositories_removed)
      ? payload.repositories_removed.map((r: { id?: number }) => Number(r?.id)).filter(Number.isFinite)
      : [];
    const added = Array.isArray(payload.repositories_added)
      ? payload.repositories_added.map((r: { id?: number }) => Number(r?.id)).filter(Number.isFinite)
      : [];
    if (removed.length) {
      await GitHubConnection.updateMany(
        { installationId, repositoryId: { $in: removed } },
        { $set: { accessStatus: "revoked" } }
      );
    }
    if (added.length) {
      await GitHubConnection.updateMany(
        { installationId, repositoryId: { $in: added } },
        { $set: { accessStatus: "active" } }
      );
    }
    await WebhookDelivery.updateOne({ deliveryId }, { $set: { status: "processed", processedAt: new Date() } });
  } else if (event === "repository" && repositoryId) {
    if (payload.action === "deleted") {
      await GitHubConnection.updateMany({ repositoryId }, { $set: { accessStatus: "revoked" } });
    } else if (payload.action === "renamed" && typeof payload.repository?.name === "string" && typeof payload.repository?.full_name === "string") {
      await GitHubConnection.updateMany(
        { repositoryId },
        {
          $set: {
            repoName: payload.repository.name,
            fullName: payload.repository.full_name,
            ...(typeof payload.repository.html_url === "string" ? { htmlUrl: payload.repository.html_url } : {})
          }
        }
      );
    }
    await WebhookDelivery.updateOne({ deliveryId }, { $set: { status: "processed", processedAt: new Date() } });
  } else {
    await WebhookDelivery.updateOne({ deliveryId }, { $set: { status: "ignored", processedAt: new Date() } });
  }

  logger.info("github_webhook_received", { deliveryId, event, repositoryId, branch });
  res.status(202).json({ success: true, accepted: true });
}));

router.use(protect);
router.post("/codebase/:projectId/analyze", safe(async (req, res) => {
  res.status(202).json({ success: true, data: await startCodebaseAnalysis(param(req, "projectId"), user(req)) });
}));
router.get("/codebase/:projectId/status", safe(async (req, res) => {
  res.json({ success: true, data: await codebaseStatus(param(req, "projectId"), user(req)) });
}));
router.get("/codebase/:projectId/revision", safe(async (req, res) => {
  res.json({ success: true, data: await codebaseRevision(param(req, "projectId"), user(req)) });
}));
router.get("/codebase/:projectId/files", safe(async (req, res) => {
  const q = parse(z.string().max(100).default(""), req.query.search);
  const lang = parse(z.string().max(40).default(""), req.query.language);
  res.json({ success: true, data: await codebaseFiles(param(req, "projectId"), user(req), q, lang) });
}));
router.get("/codebase/:projectId/symbols", safe(async (req, res) => {
  const q = parse(z.string().max(100).default(""), req.query.search);
  const kind = parse(z.string().max(40).default(""), req.query.kind);
  const page = parse(pageSchema, req.query.page ?? 1);
  const limit = parse(z.coerce.number().int().min(10).max(200).default(50), req.query.limit);
  res.json({ success: true, data: await codebaseSymbols(param(req, "projectId"), user(req), q, kind, page, limit) });
}));
router.get("/codebase/:projectId/history", safe(async (req, res) => {
  res.json({ success: true, data: await codebaseHistory(param(req, "projectId"), user(req)) });
}));
router.post("/codebase/:projectId/traces/manual", safe(async (req, res) => {
  const body = parse(z.object({
    requirementId: z.string().regex(/^[a-f0-9]{24}$/i),
    nodeId: z.string().regex(/^[a-f0-9]{32}$/i),
    note: z.string().max(200).optional()
  }), req.body);
  res.status(201).json({ success: true, data: await addManualCodeTrace(param(req, "projectId"), user(req), {
    requirementId: body.requirementId, nodeId: body.nodeId, ...(body.note !== undefined ? { note: body.note } : {})
  }) });
}));
router.delete("/codebase/:projectId/traces", safe(async (req, res) => {
  const body = parse(z.object({
    requirementId: z.string().regex(/^[a-f0-9]{24}$/i),
    nodeId: z.string().regex(/^[a-f0-9]{32}$/i)
  }), req.body);
  res.json({ success: true, data: await removeCodeTrace(param(req, "projectId"), user(req), body.requirementId, body.nodeId) });
}));
router.get("/codebase/:projectId/graph", safe(async (req, res) => {
  const options = parse(z.object({ search: z.string().max(100).default(""), kind: z.string().max(40).default(""),
    type: z.string().max(40).default(""), focus: z.string().regex(/^([a-f0-9]{32})?$/).default("") }), req.query);
  res.json({ success: true, data: await codebaseGraph(param(req, "projectId"), user(req), options) });
}));
router.post("/codebase/:projectId/traces", safe(async (req, res) => {
  res.json({ success: true, data: await suggestCodeTraces(param(req, "projectId"), user(req)) });
}));
router.patch("/codebase/:projectId/traces", safe(async (req, res) => {
  const body = parse(z.object({
    requirementId: z.string().regex(/^[a-f0-9]{24}$/i),
    nodeId: z.string().regex(/^[a-f0-9]{32}$/i),
    status: z.enum(["pending_review", "accepted", "rejected"])
  }), req.body);
  res.json({ success: true, data: await reviewCodeTrace(param(req, "projectId"), user(req), body) });
}));
router.post("/install", safe(async (req, res) => {
  const body = parse(z.object({ projectId: z.string() }), req.body);
  const nonce = randomBytes(32).toString("base64url");
  const url = await beginGitHub(user(req), body.projectId, nonce);
  res.cookie(cookieName, nonce, { ...cookieOptions, maxAge: 10 * 60_000 });
  res.json({ success: true, data: { url } });
}));
router.post("/install/existing", safe(async (req, res) => {
  const body = parse(z.object({ projectId: z.string(), installationId: positiveId }), req.body);
  res.json({ success: true, data: await registerInstallation(user(req), body.projectId, body.installationId) });
}));
router.get("/repositories", safe(async (req, res) => {
  const page = parse(pageSchema, req.query.page ?? 1);
  const query = parse(z.string().trim().max(100), req.query.q ?? "");
  res.json({ success: true, data: await listRepositories(user(req), page, query) });
}));
router.get("/repositories/:owner/:repo/branches", safe(async (req, res) => {
  const owner = parse(name, param(req, "owner"));
  const repo = parse(name, param(req, "repo"));
  const installationId = parse(positiveId, req.query.installationId);
  const page = parse(pageSchema, req.query.page ?? 1);
  res.json({ success: true, data: await listBranches(user(req), installationId, owner, repo, page) });
}));
router.post("/connect", safe(async (req, res) => {
  const body = parse(z.object({ projectId: z.string(), installationId: positiveId, repositoryId: positiveId,
    owner: name, repoName: name, selectedBranch: branch }), req.body);
  res.json({ success: true, data: await connectRepository(user(req), body) });
}));
router.get("/project/:projectId", safe(async (req, res) => {
  res.json({ success: true, data: await getConnection(param(req, "projectId"), user(req)) });
}));
router.delete("/project/:projectId", safe(async (req, res) => {
  await disconnectRepository(param(req, "projectId"), user(req));
  res.json({ success: true });
}));
export default router;

