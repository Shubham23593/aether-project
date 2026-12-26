import { Router } from "express";
import type { Request, Response } from "express";
import jwt from "jsonwebtoken";
import { protect } from "../middleware/auth.middleware.js";
import { asyncHandler } from "../utils/async-handler.js";
import { HttpError } from "../utils/http-error.js";
import { getProjectById } from "../services/project.service.js";
import {
  cancelProjectJob,
  getProjectJob,
  getQueueInfo,
  listProjectJobs,
  projectEvents,
  retryProjectJob
} from "../services/job.service.js";
import { getGraphSyncStatus, enqueueGraphSync } from "../services/neo4j-sync.service.js";
import DocumentModel from "../models/Document.js";
import Requirement from "../models/Requirement.js";
import { GitHubConnection } from "../models/GitHub.js";
import { DevActivity, WorkspaceSession } from "../models/DevActivity.js";
import { McpConnection, McpPairingRequest, McpTaskRequest } from "../models/Mcp.js";
import mongoose from "mongoose";

const router = Router();

function param(req: Request, key: string) {
  const value = req.params[key];
  if (typeof value !== "string") throw new HttpError(400, `Invalid ${key}`);
  return value;
}

// SSE stream supporting Bearer header or ?token= for browser EventSource compatibility.
router.get("/:projectId/events", asyncHandler(async (req: Request, res: Response) => {
  const header = req.headers.authorization;
  const queryToken = typeof req.query.token === "string" ? req.query.token : "";
  const token = header?.startsWith("Bearer ") ? header.slice(7) : queryToken;
  if (!token || !process.env.JWT_SECRET) throw new HttpError(401, "Sign in to continue");
  let userId = "";
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET) as { userId?: string };
    userId = String(decoded.userId || "");
  } catch {
    throw new HttpError(401, "Authentication token is invalid or expired");
  }
  const projectId = param(req, "projectId");
  await getProjectById(projectId, userId);

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const write = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  write("connected", { projectId, ts: new Date().toISOString() });

  const listener = (payload: { event: string; data: unknown }) => write(payload.event, payload.data);
  const channel = `project:${projectId}`;
  projectEvents.on(channel, listener);
  const keepAlive = setInterval(() => res.write(": keepalive\n\n"), 20_000);

  req.on("close", () => {
    clearInterval(keepAlive);
    projectEvents.off(channel, listener);
    res.end();
  });
}));

router.use(protect);

async function authorizedProject(req: Request) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  const projectId = param(req, "projectId");
  const project = await getProjectById(projectId, req.userId);
  return { projectId, project, userId: req.userId };
}

router.get("/:projectId/jobs", asyncHandler(async (req, res) => {
  const { projectId } = await authorizedProject(req);
  const jobs = await listProjectJobs(projectId, Number(req.query.limit) || 20);
  res.json({ success: true, data: { jobs, queue: getQueueInfo() } });
}));

router.get("/:projectId/jobs/:jobId", asyncHandler(async (req, res) => {
  const { projectId } = await authorizedProject(req);
  res.json({ success: true, data: await getProjectJob(projectId, param(req, "jobId")) });
}));

router.post("/:projectId/jobs/:jobId/cancel", asyncHandler(async (req, res) => {
  const { projectId } = await authorizedProject(req);
  res.json({ success: true, data: await cancelProjectJob(projectId, param(req, "jobId")) });
}));

router.post("/:projectId/jobs/:jobId/retry", asyncHandler(async (req, res) => {
  const { projectId } = await authorizedProject(req);
  res.json({ success: true, data: await retryProjectJob(projectId, param(req, "jobId")) });
}));

router.get("/:projectId/overview", asyncHandler(async (req, res) => {
  const { projectId, project } = await authorizedProject(req);
  const projectObjectId = new mongoose.Types.ObjectId(projectId);
  const [
    documentsCount,
    indexedDocsCount,
    reqStats,
    connection,
    sessions,
    recentEvents,
    jobs,
    graphSync,
    pendingMcpReviews,
    activeMcpConnections
  ] = await Promise.all([
    DocumentModel.countDocuments({ projectId: projectObjectId }),
    DocumentModel.countDocuments({ projectId: projectObjectId, activeChunkGeneration: { $type: "string" } }),
    Requirement.aggregate([
      { $match: { projectId: projectObjectId } },
      { $group: { _id: "$status", count: { $sum: 1 } } }
    ]),
    GitHubConnection.findOne({ projectId: projectObjectId }).select("fullName selectedBranch htmlUrl visibility lastSyncedAt analysis.status analysis.summary analysis.assessment analysis.traces analysis.snapshot.commitSha analysis.snapshot.analysedAt").lean(),
    WorkspaceSession.find({ projectId: projectObjectId }).sort({ lastHeartbeatAt: -1 }).limit(10).lean(),
    DevActivity.find({ projectId: projectObjectId }).sort({ occurredAt: -1 }).limit(8).select("eventType filePath userName branch occurredAt relatedRequirements").lean(),
    listProjectJobs(projectId, 8),
    getGraphSyncStatus(projectId),
    McpTaskRequest.countDocuments({ projectId: projectObjectId, status: "pending_review", expiresAt: { $gt: new Date() } }),
    McpConnection.countDocuments({ projectId: projectObjectId, status: "active", expiresAt: { $gt: new Date() } })
  ]);

  const counts = { total: 0, accepted: 0, pending_review: 0, rejected: 0 };
  for (const row of reqStats) {
    counts.total += row.count;
    if (row._id in counts) counts[row._id as "accepted" | "pending_review" | "rejected"] = row.count;
  }

  const nowMs = Date.now();
  const activeSessions = sessions.filter((s) => s.status === "active" && nowMs - new Date(s.lastHeartbeatAt).getTime() <= 5 * 60_000).length;
  const analysis = connection?.analysis as Record<string, any> | undefined;
  const traces = (analysis?.traces || []) as Array<{ status?: string }>;
  const acceptedTraces = traces.filter((t) => t.status === "accepted").length;
  const pendingTraces = traces.filter((t) => (t.status || "pending_review") === "pending_review").length;
  const analysisDone = analysis?.status === "complete";

  const checklist = [
    { id: "create_project", label: "Create project", done: true, view: "settings" },
    { id: "upload_docs", label: "Upload project documents", done: documentsCount > 0, view: "documents" },
    { id: "extract_reqs", label: "Extract requirements", done: counts.total > 0, view: "documents" },
    { id: "review_reqs", label: "Review & approve requirements", done: counts.accepted > 0, view: "requirements" },
    { id: "sync_graph", label: "Synchronize Intent Graph", done: graphSync.status === "synced" && counts.accepted > 0, view: "intent-graph" },
    { id: "connect_github", label: "Connect GitHub repository", done: Boolean(connection), view: "integrations" },
    { id: "analyze_code", label: "Analyze codebase", done: analysisDone, view: "codebase" },
    { id: "review_traces", label: "Review trace links", done: acceptedTraces > 0 && pendingTraces === 0, view: "codebase" },
    { id: "connect_vscode", label: "Connect VS Code extension", done: sessions.length > 0, view: "integrations" },
    { id: "start_tracking", label: "Start development tracking", done: recentEvents.length > 0, view: "activity" }
  ];

  let nextAction = { label: "All core setup steps completed", description: "Keep reviewing updates, code changes, and requirement links as you build.", view: "overview" };
  if (documentsCount === 0) nextAction = { label: "Upload your first document", description: "Add a PDF, DOCX, TXT, or Markdown specification to extract requirements.", view: "documents" };
  else if (counts.total === 0) nextAction = { label: "Extract requirements", description: "Run extraction on your uploaded document to build your structured checklist.", view: "documents" };
  else if (counts.pending_review > 0) nextAction = { label: "Review extracted requirements", description: `${counts.pending_review} requirement(s) are waiting for your review.`, view: "requirements" };
  else if (graphSync.status !== "synced" && counts.accepted > 0) nextAction = { label: "Synchronize Intent Graph", description: "Sync approved requirements with Neo4j so trace matching stays current.", view: "intent-graph" };
  else if (!connection) nextAction = { label: "Connect GitHub repository", description: "Connect your repository to inspect code structure and link requirements.", view: "integrations" };
  else if (!analysisDone) nextAction = { label: "Update codebase analysis", description: "Parse repository symbols and relationships into the Codebase Graph.", view: "codebase" };
  else if (traces.length === 0 || pendingTraces > 0) nextAction = { label: "Review trace links", description: pendingTraces > 0 ? `${pendingTraces} suggested link(s) need review.` : "Generate requirement-to-code link suggestions.", view: "codebase" };
  else if (activeSessions === 0) nextAction = { label: "Connect VS Code", description: "Link your editor to stream live file changes and impacted requirements.", view: "activity" };

  res.json({
    success: true,
    data: {
      project: {
        id: String(project._id),
        name: project.name,
        description: project.description || "",
        status: project.status,
        createdAt: (project as unknown as { createdAt?: Date }).createdAt,
        updatedAt: (project as unknown as { updatedAt?: Date }).updatedAt
      },
      metrics: {
        documents: documentsCount,
        indexedDocuments: indexedDocsCount,
        requirementsTotal: counts.total,
        requirementsApproved: counts.accepted,
        requirementsPending: counts.pending_review,
        requirementsRejected: counts.rejected,
        connectedRepositories: connection ? 1 : 0,
        recentChanges: recentEvents.length,
        activeSessions,
        acceptedTraces,
        pendingTraces,
        pendingMcpReviews,
        activeMcpConnections
      },
      repository: connection ? {
        fullName: connection.fullName,
        branch: connection.selectedBranch,
        htmlUrl: connection.htmlUrl,
        visibility: connection.visibility,
        analysisStatus: analysis?.status || "not_started",
        lastAnalyzedAt: analysis?.snapshot?.analysedAt || analysis?.assessment?.analysedAt || connection.lastSyncedAt || null,
        commitSha: analysis?.snapshot?.commitSha || analysis?.assessment?.commitSha || ""
      } : null,
      graphSync,
      checklist,
      nextAction,
      recentEvents: recentEvents.map((e) => ({
        id: String(e._id),
        eventType: e.eventType,
        filePath: e.filePath,
        userName: e.userName,
        branch: e.branch || "",
        occurredAt: e.occurredAt,
        requirementNames: (e.relatedRequirements || []).map((r) => r.requirementName)
      })),
      jobs
    }
  });
}));

router.post("/:projectId/graph/retry-sync", asyncHandler(async (req, res) => {
  const { projectId } = await authorizedProject(req);
  await enqueueGraphSync(projectId, "manual_retry");
  res.json({ success: true, data: await getGraphSyncStatus(projectId) });
}));

router.get("/:projectId/search", asyncHandler(async (req, res) => {
  const { projectId } = await authorizedProject(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
  if (q.length < 2) {
    res.json({ success: true, data: { documents: [], requirements: [], files: [], symbols: [], traces: [] } });
    return;
  }
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rx = new RegExp(escaped, "i");
  const lower = q.toLowerCase();

  const [docs, reqs, conn] = await Promise.all([
    DocumentModel.find({ projectId, originalName: rx }).select("originalName fileType updatedAt version").limit(8).lean(),
    Requirement.find({ projectId, $or: [{ requirementId: rx }, { title: rx }, { description: rx }, { primaryCategory: rx }] })
      .select("requirementId title description status primaryCategory").limit(12).lean(),
    GitHubConnection.findOne({ projectId }).select("analysis.snapshot.nodes analysis.traces").lean()
  ]);

  const analysis = conn?.analysis as { snapshot?: { nodes?: Array<{ id: string; kind: string; name: string; path: string; language: string; line: number }> }; traces?: Array<{ requirementId: string; requirementName: string; nodeId: string; nodeName: string; nodePath?: string; status?: string }> } | undefined;
  const nodes = analysis?.snapshot?.nodes || [];
  const files = nodes
    .filter((n) => n.kind === "File" && (n.name.toLowerCase().includes(lower) || n.path.toLowerCase().includes(lower)))
    .slice(0, 8)
    .map((n) => ({ id: n.id, name: n.name, path: n.path, language: n.language }));
  const symbols = nodes
    .filter((n) => ["Function", "Method", "Class", "Component", "APIEndpoint", "DatabaseModel"].includes(n.kind) && (n.name.toLowerCase().includes(lower) || n.path.toLowerCase().includes(lower)))
    .slice(0, 10)
    .map((n) => ({ id: n.id, name: n.name, kind: n.kind, path: n.path, line: n.line }));
  const traces = (analysis?.traces || [])
    .filter((t) => `${t.requirementName} ${t.nodeName} ${t.nodePath || ""}`.toLowerCase().includes(lower))
    .slice(0, 8);

  res.json({
    success: true,
    data: {
      documents: docs.map((d) => ({ id: String(d._id), name: d.originalName, fileType: d.fileType, version: d.version || 1, updatedAt: d.updatedAt })),
      requirements: reqs.map((r) => ({ id: String(r._id), requirementId: r.requirementId, title: r.title || "", description: r.description, status: r.status, category: r.primaryCategory })),
      files,
      symbols,
      traces
    }
  });
}));

router.get("/:projectId/notifications", asyncHandler(async (req, res) => {
  const { projectId } = await authorizedProject(req);
  const [failedJobs, pendingReqs, graphSync, conn, sessions, pendingMcpTasks, pendingMcpPairs] = await Promise.all([
    listProjectJobs(projectId, 10),
    Requirement.countDocuments({ projectId, status: "pending_review" }),
    getGraphSyncStatus(projectId),
    GitHubConnection.findOne({ projectId }).select("fullName analysis.status analysis.message analysis.traces").lean(),
    WorkspaceSession.find({ projectId }).sort({ lastHeartbeatAt: -1 }).limit(3).lean(),
    McpTaskRequest.find({ projectId, status: "pending_review", expiresAt: { $gt: new Date() } }).sort({ updatedAt: -1 }).limit(5).select("taskId task").lean(),
    McpPairingRequest.find({ projectId, status: "pending", expiresAt: { $gt: new Date() } }).select("userCode name").lean()
  ]);

  const items: Array<{ id: string; tone: string; title: string; body: string; view: string; ts?: string | Date }> = [];
  for (const job of failedJobs.filter((j) => j.status === "failed").slice(0, 3)) {
    items.push({ id: `job-fail-${job.jobId}`, tone: "error", title: `Background job failed (${job.type.replaceAll("_", " ")})`, body: job.errorMessage || "Open to retry.", view: "overview", ts: job.finishedAt });
  }
  if (pendingReqs > 0) {
    items.push({ id: `req-pending-${pendingReqs}`, tone: "warning", title: `${pendingReqs} requirement(s) need review`, body: "Approve valid requirements or reject duplicates.", view: "requirements" });
  }
  if (graphSync.status === "failed") {
    items.push({ id: `graph-fail-${graphSync.lastRequestedAt || "now"}`, tone: "error", title: "Graph synchronization failed", body: graphSync.lastError || "Retry Neo4j sync.", view: "intent-graph" });
  } else if (graphSync.status === "pending") {
    items.push({ id: `graph-pending-${graphSync.pendingChangesCount}`, tone: "info", title: "Intent Graph sync in progress", body: `${graphSync.pendingChangesCount} change(s) queued for Neo4j.`, view: "intent-graph" });
  }
  const analysis = conn?.analysis as { status?: string; message?: string; traces?: Array<{ status?: string }> } | undefined;
  if (analysis?.status === "failed") {
    items.push({ id: `code-fail-${conn?.fullName}`, tone: "error", title: "Repository analysis failed", body: analysis.message || "Check GitHub access and retry.", view: "codebase" });
  }
  const pendingTraces = (analysis?.traces || []).filter((t) => (t.status || "pending_review") === "pending_review").length;
  if (pendingTraces > 0) {
    items.push({ id: `trace-pending-${pendingTraces}`, tone: "warning", title: `${pendingTraces} suggested code link(s) to review`, body: "Accept verified links or reject weak matches.", view: "codebase" });
  }
  const activeSession = sessions.find((s) => s.status === "active" && Date.now() - new Date(s.lastHeartbeatAt).getTime() <= 5 * 60_000);
  if (activeSession && conn?.fullName && activeSession.repoFullName && activeSession.repoFullName.toLowerCase() !== conn.fullName.toLowerCase()) {
    items.push({ id: `vscode-mismatch-${activeSession.sessionKey}`, tone: "warning", title: "VS Code workspace mismatch", body: `Opened ${activeSession.repoFullName} instead of ${conn.fullName}.`, view: "activity" });
  }
  for (const pair of pendingMcpPairs) {
    items.push({
      id: `mcp-pair-${pair.userCode}`,
      tone: "warning",
      title: `AI agent pairing awaiting confirmation (${pair.userCode})`,
      body: `Confirm or reject pairing for "${pair.name}".`,
      view: `integrations&tab=agents&pairCode=${encodeURIComponent(pair.userCode)}`
    });
  }
  for (const task of pendingMcpTasks) {
    items.push({
      id: `mcp-task-${task.taskId}`,
      tone: "info",
      title: "Agent context preview needs approval",
      body: String(task.task || "").slice(0, 90),
      view: `integrations&tab=agents&mcpTab=tasks&mcpTask=${encodeURIComponent(task.taskId)}`
    });
  }
  res.json({ success: true, data: items });
}));

export default router;
