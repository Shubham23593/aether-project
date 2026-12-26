import { createHash, randomBytes } from "node:crypto";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import neo4jDriver from "../config/neo4j.js";
import Project from "../models/Project.js";
import Requirement, { RequirementBaseline } from "../models/Requirement.js";
import DocumentModel from "../models/Document.js";
import DocumentChunk from "../models/DocumentChunk.js";
import { GitHubConnection } from "../models/GitHub.js";
import { WorkspaceSession } from "../models/DevActivity.js";
import {
  McpAgentSession,
  McpConnection,
  McpTaskRequest,
  McpTaskSnapshot,
  McpToolAudit,
  type McpScope
} from "../models/Mcp.js";
import { searchSimilarChunks, computeLexicalScore } from "./documentChunk.service.js";
import { requestEmbeddings } from "./ai-service.client.js";
import { isIgnoredActivityPath } from "./activity.service.js";
import { redactString } from "../utils/logger.js";
import { emitProjectEvent } from "./job.service.js";
import { HttpError } from "../utils/http-error.js";
import { assertHumanProjectAccess, type AuthenticatedMcp } from "./mcp-auth.service.js";

const RULE_CATEGORIES = new Set([
  "Security Requirements",
  "Compliance Requirements",
  "Data and Privacy Requirements",
  "Reliability and Availability Requirements",
  "Non-Functional Requirements"
]);

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "add", "fix", "update", "change", "create", "make", "implement", "support",
  "must", "shall", "should", "will", "can", "into", "when", "then", "user",
  "users", "system", "app", "application", "feature", "task", "code", "file"
]);

const MAX_REQS = 25;
const MAX_RULES = 20;
const MAX_EXCERPTS = 12;
const MAX_EXCERPT_CHARS = 700;
const MAX_FILES = 30;
const MAX_SYMBOLS = 40;
const MAX_DEPS = 60;
const MAX_TRACES = 30;

function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(10).toString("base64url")}`;
}

function safeText(raw: unknown, maxLen: number): string {
  const s = typeof raw === "string" ? raw : "";
  return redactString(s).trim().slice(0, maxLen);
}

function extractKeywords(text: string): string[] {
  const words = text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .match(/[a-z0-9]{3,}/g) || [];
  return [...new Set(words.filter((w) => !STOP_WORDS.has(w)))].slice(0, 24);
}

function keywordScore(keywords: string[], text: string): number {
  if (!keywords.length) return 0;
  const hay = text.toLowerCase();
  let hits = 0;
  for (const kw of keywords) {
    if (hay.includes(kw)) hits++;
  }
  return hits / keywords.length;
}

function fingerprintTraces(traces: Array<{ requirementId: string; nodeId: string; status?: string | undefined; fileSha?: string | undefined }>): string {
  const canonical = traces
    .filter((t) => t.status === "accepted")
    .map((t) => `${t.requirementId}:${t.nodeId}:${t.fileSha || ""}`)
    .sort()
    .join("|");
  return createHash("sha256").update(canonical).digest("hex").slice(0, 24);
}

export function safeReviewUrl(projectId: string, taskId: string): string {
  return `${env.FRONTEND_URL.replace(/\/$/, "")}/projects/${projectId}?view=integrations&tab=agents&mcpTab=tasks&mcpTask=${encodeURIComponent(taskId)}`;
}

type DraftBuildInput = {
  projectId: string;
  taskId: string;
  taskRequestObjectId: mongoose.Types.ObjectId;
  connectionId: mongoose.Types.ObjectId;
  userId: string;
  task: string;
  requirementHints: string[];
  scope: McpScope;
  reviewVersion: number;
  excludedKeys: string[];
  expiresAt: Date;
};

type TraceItem = {
  requirementId: string;
  requirementName: string;
  nodeId: string;
  nodeName: string;
  nodePath?: string;
  nodeKind?: string;
  nodeLine?: number;
  confidence: number;
  evidence?: string[];
  explanation?: string;
  fileSha?: string;
  status?: string;
  manual?: boolean;
  stale?: boolean;
};

type SnapshotNode = {
  id: string;
  kind: string;
  name: string;
  path: string;
  language: string;
  line: number;
  endLine: number;
};

type SnapshotEdge = { id: string; source: string; target: string; type: string };

export async function buildDraftSnapshot(input: DraftBuildInput) {
  const excluded = new Set(input.excludedKeys);
  const warnings: string[] = [];
  const omissions: string[] = [];
  const keywords = extractKeywords(`${input.task} ${input.requirementHints.join(" ")}`);
  const hintSet = new Set(input.requirementHints.map((h) => h.trim().toUpperCase()).filter(Boolean));

  const [project, acceptedReqs, latestBaseline, docs, ghConn] = await Promise.all([
    Project.findById(input.projectId).select("name description status").lean(),
    Requirement.find({ projectId: input.projectId, status: "accepted" })
      .select("requirementId title description requirementType primaryCategory priority tags version source supportingText acceptanceCriteria links documentId")
      .sort({ requirementId: 1 })
      .lean(),
    RequirementBaseline.findOne({ projectId: input.projectId })
      .sort({ createdAt: -1 })
      .select("name items createdAt")
      .lean(),
    DocumentModel.find({ projectId: input.projectId })
      .select("originalName version activeChunkGeneration fileType updatedAt")
      .lean(),
    input.scope === "requirements_and_code"
      ? GitHubConnection.findOne({ projectId: input.projectId })
        .select("fullName selectedBranch accessStatus analysis.status analysis.snapshot analysis.traces")
        .lean()
      : Promise.resolve(null)
  ]);

  if (!project) throw new HttpError(404, "Project not found");

  const docById = new Map(docs.map((d) => [String(d._id), d]));
  const reqByObjectId = new Map(acceptedReqs.map((r) => [String(r._id), r]));

  if (!acceptedReqs.length) {
    warnings.push("No approved requirements exist in this project. Draft, pending, and rejected requirements are strictly excluded. Approve requirements in the Requirements view first.");
  }

  const scoredReqs = acceptedReqs.map((r) => {
    const isHinted = hintSet.has(r.requirementId.toUpperCase()) || hintSet.has(String(r._id).toUpperCase());
    const hay = `${r.requirementId} ${r.title || ""} ${r.description} ${r.primaryCategory} ${(r.tags || []).join(" ")}`;
    const score = (isHinted ? 2.0 : 0) + keywordScore(keywords, hay) + (RULE_CATEGORIES.has(r.primaryCategory) ? 0.15 : 0);
    return { r, score, isHinted };
  }).sort((a, b) => b.score - a.score || a.r.requirementId.localeCompare(b.r.requirementId));

  const candidateReqs = scoredReqs.filter((item, idx) => item.isHinted || item.score > 0 || idx < 8);
  if (candidateReqs.length > MAX_REQS) {
    omissions.push(`Omitted ${candidateReqs.length - MAX_REQS} lower-ranked approved requirement(s) to stay within the ${MAX_REQS}-requirement context limit.`);
  }

  const reqFingerprints: Record<string, number> = {};
  const selectedReqsRaw = candidateReqs
    .slice(0, MAX_REQS)
    .map((item) => item.r)
    .filter((r) => !excluded.has(`req:${r.requirementId}`));

  const selectedReqIds = new Set(selectedReqsRaw.map((r) => String(r._id)));
  const selectedReqNames = new Set(selectedReqsRaw.map((r) => r.requirementId));

  let graphStatus = "mongodb_approved_links";
  const neo4jEdgesBySource = new Map<string, Array<{ targetId: string; type: string }>>();
  if (selectedReqsRaw.length > 0) {
    const session = neo4jDriver.session();
    try {
      const res = await session.executeRead((tx) =>
        tx.run(
          "MATCH (a:AetherRequirement {projectId: $projectId})-[rel:AETHER_LINK]->(b:AetherRequirement {projectId: $projectId}) " +
          "WHERE a.id IN $ids AND b.id IN $ids RETURN a.id AS source, b.id AS target, rel.type AS type",
          { projectId: input.projectId, ids: [...selectedReqIds] }
        )
      );
      for (const rec of res.records) {
        const src = String(rec.get("source"));
        const list = neo4jEdgesBySource.get(src) || [];
        list.push({ targetId: String(rec.get("target")), type: String(rec.get("type")) });
        neo4jEdgesBySource.set(src, list);
      }
      graphStatus = "neo4j_synced";
    } catch {
      graphStatus = "neo4j_unavailable_fallback_mongodb";
      warnings.push("Neo4j Intent Graph is currently unavailable or out of sync. Using approved MongoDB relationships only.");
    } finally {
      await session.close();
    }
  }

  const frozenRequirements = selectedReqsRaw.map((r) => {
    const ver = r.version || 1;
    reqFingerprints[String(r._id)] = ver;
    const approvedCriteria = (r.acceptanceCriteria || [])
      .filter((c) => c.approved === true)
      .map((c) => ({ id: c.id, text: safeText(c.text, 500), format: c.format, origin: c.origin }));
    const rawLinks = neo4jEdgesBySource.get(String(r._id)) ?? (r.links || []).map((l) => ({
      targetId: String(l.targetId),
      type: l.type
    }));
    const dependencies = rawLinks
      .filter((l) => selectedReqIds.has(l.targetId) || reqByObjectId.has(l.targetId))
      .map((l) => ({
        requirementId: reqByObjectId.get(l.targetId)?.requirementId || l.targetId,
        type: l.type
      }));
    return {
      key: `req:${r.requirementId}`,
      id: String(r._id),
      requirementId: r.requirementId,
      title: safeText(r.title || "", 200),
      description: safeText(r.description, 1500),
      requirementType: r.requirementType,
      category: r.primaryCategory,
      priority: r.priority,
      version: ver,
      source: {
        documentId: r.source?.documentId || "",
        documentName: safeText(r.source?.documentName || "", 160),
        page: r.source?.page ?? null,
        section: r.source?.section ?? null
      },
      approvedAcceptanceCriteria: approvedCriteria,
      dependencies
    };
  });

  const frozenRules = acceptedReqs
    .filter((r) => RULE_CATEGORIES.has(r.primaryCategory))
    .filter((r) => !excluded.has(`rule:${r.requirementId}`))
    .slice(0, MAX_RULES)
    .map((r) => {
      reqFingerprints[String(r._id)] = r.version || 1;
      return {
        key: `rule:${r.requirementId}`,
        requirementId: r.requirementId,
        version: r.version || 1,
        category: r.primaryCategory,
        priority: r.priority,
        statement: safeText(r.description, 1000),
        source: {
          documentName: safeText(r.source?.documentName || "", 160),
          page: r.source?.page ?? null,
          section: r.source?.section ?? null
        }
      };
    });

  const docFingerprints: Record<string, number> = {};
  const frozenExcerpts: Array<Record<string, unknown>> = [];
  const indexedDocs = docs.filter((d) => Boolean(d.activeChunkGeneration));

  if (!indexedDocs.length) {
    if (docs.length > 0) {
      warnings.push("Uploaded documents are not indexed for chunk retrieval yet. Index documents in Documents to include supporting excerpts.");
    }
  } else {
    let rankedChunks: Array<{
      documentId: unknown;
      chunkIndex: number;
      text: string;
      section?: string | null | undefined;
      pageNumber?: number | null | undefined;
      similarity: number;
    }> = [];
    try {
      const [queryVec] = await requestEmbeddings([input.task], "query", 15_000);
      if (queryVec?.length === 384) {
        rankedChunks = await searchSimilarChunks(input.projectId, input.userId, queryVec, MAX_EXCERPTS, input.task);
      }
    } catch {
      warnings.push("AI embedding service is unavailable; used lexical keyword matching over indexed document chunks.");
      const activeGens = indexedDocs.map((d) => d.activeChunkGeneration).filter((g): g is string => Boolean(g));
      const pool = await DocumentChunk.find({
        projectId: new mongoose.Types.ObjectId(input.projectId),
        generation: { $in: activeGens }
      })
        .select("documentId chunkIndex text section pageNumber")
        .limit(400)
        .lean();
      rankedChunks = pool
        .map((c) => ({
          documentId: c.documentId,
          chunkIndex: c.chunkIndex,
          text: c.text,
          section: c.section ?? null,
          pageNumber: c.pageNumber ?? null,
          similarity: computeLexicalScore(input.task, c.text, c.section)
        }))
        .filter((c) => c.similarity > 0)
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, MAX_EXCERPTS);
    }

    const seenExcerpt = new Set<string>();
    for (const chunk of rankedChunks) {
      const docId = String(chunk.documentId);
      const key = `doc:${docId}:${chunk.chunkIndex}`;
      if (excluded.has(key) || seenExcerpt.has(key)) continue;
      seenExcerpt.add(key);
      const docMeta = docById.get(docId);
      if (!docMeta) continue;
      docFingerprints[docId] = docMeta.version || 1;
      frozenExcerpts.push({
        key,
        documentId: docId,
        documentName: safeText(docMeta.originalName, 160),
        documentVersion: docMeta.version || 1,
        chunkIndex: chunk.chunkIndex,
        pageNumber: chunk.pageNumber ?? null,
        section: chunk.section ?? null,
        score: Math.round((chunk.similarity || 0) * 1000) / 1000,
        excerpt: safeText(chunk.text, MAX_EXCERPT_CHARS)
      });
      if (frozenExcerpts.length >= MAX_EXCERPTS) break;
    }
  }

  let repository: string | null = null;
  let branch: string | null = null;
  let analyzedCommitSha: string | null = null;
  let traceFingerprint = fingerprintTraces([]);
  const frozenFiles: Array<Record<string, unknown>> = [];
  const frozenSymbols: Array<Record<string, unknown>> = [];
  const frozenDeps: Array<Record<string, unknown>> = [];
  const frozenTraces: Array<Record<string, unknown>> = [];

  if (input.scope === "requirements_only") {
    warnings.push("Connection or task scope is requirements-only; codebase references are withheld.");
  } else if (!ghConn || ghConn.accessStatus === "revoked") {
    warnings.push(ghConn?.accessStatus === "revoked"
      ? "GitHub repository access was revoked; code evidence is unavailable."
      : "No GitHub repository is connected; context contains requirements and documents only.");
  } else {
    repository = ghConn.fullName;
    branch = ghConn.selectedBranch;
    const analysis = ghConn.analysis as {
      status?: string;
      snapshot?: { commitSha?: string; nodes?: SnapshotNode[]; edges?: SnapshotEdge[] };
      traces?: TraceItem[];
    } | undefined;
    const snap = analysis?.snapshot;
    if (analysis?.status !== "complete" || !snap?.nodes?.length) {
      warnings.push("Repository is connected but has no completed codebase analysis yet; code references are unavailable.");
    } else {
      analyzedCommitSha = snap.commitSha || null;
      const acceptedTraces = (analysis?.traces || []).filter(
        (t) => t.status === "accepted" && !t.stale && (selectedReqIds.has(t.requirementId) || selectedReqNames.has(t.requirementName))
      );
      traceFingerprint = fingerprintTraces(acceptedTraces);

      const safeNodes = snap.nodes.filter((n) => !n.path || !isIgnoredActivityPath(n.path));
      const tracedNodeIds = new Set(acceptedTraces.map((t) => t.nodeId));
      const scoredNodes = safeNodes
        .filter((n) => ["Class", "Function", "Method", "Component", "APIEndpoint", "DatabaseModel"].includes(n.kind))
        .map((n) => ({
          node: n,
          score: (tracedNodeIds.has(n.id) ? 2.0 : 0) + keywordScore(keywords, `${n.name} ${n.path}`)
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score);

      const selectedNodeIds = new Set<string>();
      const selectedPaths = new Set<string>();

      for (const { node } of scoredNodes.slice(0, MAX_SYMBOLS)) {
        const key = `sym:${node.id}`;
        if (excluded.has(key)) continue;
        selectedNodeIds.add(node.id);
        if (node.path) selectedPaths.add(node.path);
        frozenSymbols.push({
          key,
          id: node.id,
          kind: node.kind,
          name: node.name,
          path: node.path,
          language: node.language,
          line: node.line,
          endLine: node.endLine
        });
      }
      if (scoredNodes.length > MAX_SYMBOLS) {
        omissions.push(`Omitted ${scoredNodes.length - MAX_SYMBOLS} lower-ranked symbol(s) to stay within the ${MAX_SYMBOLS}-symbol limit.`);
      }

      const fileNodes = safeNodes.filter((n) => n.kind === "File" && (selectedPaths.has(n.path) || keywordScore(keywords, n.path) > 0));
      for (const fn of fileNodes.slice(0, MAX_FILES)) {
        const key = `file:${fn.path}`;
        if (excluded.has(key)) continue;
        frozenFiles.push({
          key,
          path: fn.path,
          name: fn.name,
          language: fn.language
        });
      }

      const nodeById = new Map(safeNodes.map((n) => [n.id, n]));
      for (const edge of snap.edges || []) {
        if (!["CALLS", "IMPORTS", "DEPENDS_ON", "USES", "RENDERS", "ACCESSES"].includes(edge.type)) continue;
        if (!selectedNodeIds.has(edge.source) && !selectedNodeIds.has(edge.target)) continue;
        const src = nodeById.get(edge.source);
        const tgt = nodeById.get(edge.target);
        if (!src || !tgt) continue;
        frozenDeps.push({
          source: src.path ? `${src.name} (${src.path})` : src.name,
          target: tgt.path ? `${tgt.name} (${tgt.path})` : tgt.name,
          type: edge.type
        });
        if (frozenDeps.length >= MAX_DEPS) break;
      }

      for (const t of acceptedTraces.slice(0, MAX_TRACES)) {
        if (t.nodePath && isIgnoredActivityPath(t.nodePath)) continue;
        const key = `trace:${t.requirementId}:${t.nodeId}`;
        if (excluded.has(key)) continue;
        frozenTraces.push({
          key,
          requirementId: t.requirementName,
          requirementObjectId: t.requirementId,
          nodeId: t.nodeId,
          nodeName: t.nodeName,
          nodeKind: t.nodeKind || "",
          nodePath: t.nodePath || "",
          nodeLine: t.nodeLine ?? null,
          confidence: t.confidence,
          evidence: t.evidence || [],
          explanation: safeText(t.explanation || "", 300),
          manual: Boolean(t.manual),
          analyzedCommitSha
        });
      }
      if (!acceptedTraces.length) {
        warnings.push("No accepted requirement-to-code trace links matched this task. Rejected and pending trace suggestions are excluded.");
      }
    }
  }

  const snapshotId = makeId("snap");
  const snapshot = await McpTaskSnapshot.create({
    snapshotId,
    taskRequestId: input.taskRequestObjectId,
    taskId: input.taskId,
    projectId: new mongoose.Types.ObjectId(input.projectId),
    connectionId: input.connectionId,
    reviewVersion: input.reviewVersion,
    status: "draft",
    task: input.task,
    scope: input.scope,
    projectSummary: {
      id: input.projectId,
      name: project.name,
      description: safeText(project.description || "", 400),
      status: project.status
    },
    baselineRef: latestBaseline
      ? { id: String(latestBaseline._id), name: latestBaseline.name, itemCount: latestBaseline.items?.length || 0, createdAt: latestBaseline.createdAt }
      : null,
    repository,
    branch,
    analyzedCommitSha,
    remoteHeadSha: null,
    graphStatus,
    requirements: frozenRequirements,
    architectureRules: frozenRules,
    documentEvidence: frozenExcerpts,
    codeFiles: frozenFiles,
    codeSymbols: frozenSymbols,
    codeDependencies: frozenDeps,
    traceLinks: frozenTraces,
    warnings,
    omissions,
    sourceFingerprints: {
      reqVersions: reqFingerprints,
      docVersions: docFingerprints,
      commitSha: analyzedCommitSha || "",
      traceHash: traceFingerprint
    },
    expiresAt: input.expiresAt
  });

  return snapshot.toObject();
}

export async function createOrGetTaskRequest(input: {
  projectId: string;
  connectionId: string;
  userId: string;
  initiatedBy: "agent" | "web";
  requestId?: string | undefined;
  task: string;
  requirementHints?: string[] | undefined;
  scope?: McpScope | undefined;
}) {
  const cleanTask = safeText(input.task, 1000);
  if (!cleanTask) throw new HttpError(400, "Enter a short task description");
  const reqId = (input.requestId || "").trim().slice(0, 120);

  if (reqId) {
    const existing = await McpTaskRequest.findOne({ connectionId: input.connectionId, requestId: reqId }).lean();
    if (existing) {
      if (existing.expiresAt.getTime() <= Date.now() && existing.status !== "expired") {
        await McpTaskRequest.updateOne({ _id: existing._id }, { $set: { status: "expired", statusReason: "TASK_EXPIRED" } });
        return { task: { ...existing, status: "expired", statusReason: "TASK_EXPIRED" }, duplicate: true };
      }
      return { task: existing, duplicate: true };
    }
  }

  const conn = await McpConnection.findOne({ _id: input.connectionId, projectId: input.projectId }).lean();
  if (!conn || conn.status !== "active" || new Date(conn.expiresAt).getTime() <= Date.now()) {
    throw new HttpError(403, "Selected MCP connection is not active");
  }

  const effectiveScope: McpScope = input.scope === "requirements_only"
    ? "requirements_only"
    : conn.scope === "requirements_only"
      ? "requirements_only"
      : "requirements_and_code";

  const taskId = makeId("tsk");
  const now = Date.now();
  const expiresAt = new Date(now + env.MCP_TASK_TTL_HOURS * 60 * 60 * 1000);
  const reviewExpiresAt = new Date(now + Math.min(env.MCP_TASK_TTL_HOURS, 24) * 60 * 60 * 1000);
  const hints = (input.requirementHints || []).map((h) => h.trim().slice(0, 60)).filter(Boolean).slice(0, 15);

  const created = await McpTaskRequest.create({
    taskId,
    projectId: new mongoose.Types.ObjectId(input.projectId),
    connectionId: new mongoose.Types.ObjectId(input.connectionId),
    createdByUserId: new mongoose.Types.ObjectId(input.userId),
    initiatedBy: input.initiatedBy,
    requestId: reqId,
    task: cleanTask,
    requirementHints: hints,
    scope: effectiveScope,
    status: "preparing",
    reviewVersion: 1,
    reviewExpiresAt,
    expiresAt
  });

  try {
    const snap = await buildDraftSnapshot({
      projectId: input.projectId,
      taskId,
      taskRequestObjectId: created._id,
      connectionId: created.connectionId,
      userId: input.userId,
      task: cleanTask,
      requirementHints: hints,
      scope: effectiveScope,
      reviewVersion: 1,
      excludedKeys: [],
      expiresAt
    });
    created.activeSnapshotId = snap.snapshotId;
    created.status = "pending_review";
    created.warnings = snap.warnings || [];
    await created.save();
  } catch (err) {
    created.status = "failed";
    created.statusReason = err instanceof HttpError ? err.message : "Failed to prepare context preview";
    await created.save();
  }

  emitProjectEvent(input.projectId, "mcp_updated", { kind: "task_pending", taskId });
  return { task: created.toObject(), duplicate: false };
}

export async function reviseTaskDraft(
  projectId: string,
  userId: string,
  taskId: string,
  changes: {
    task?: string | undefined;
    scope?: McpScope | undefined;
    excludedKeys?: string[] | undefined;
    requirementHints?: string[] | undefined;
    rebuild?: boolean | undefined;
  }
) {
  await assertHumanProjectAccess(projectId, userId);
  const current = await McpTaskRequest.findOne({ taskId, projectId });
  if (!current) throw new HttpError(404, "Task context request not found");
  if (["revoked", "expired", "cancelled"].includes(current.status)) {
    throw new HttpError(409, `Cannot edit a ${current.status} task request`);
  }
  const conn = await McpConnection.findById(current.connectionId).select("scope status").lean();
  if (!conn || conn.status !== "active") {
    throw new HttpError(409, "Cannot edit task for a revoked or inactive connection");
  }

  const nextTask = changes.task !== undefined ? safeText(changes.task, 1000) : current.task;
  if (!nextTask) throw new HttpError(400, "Task description cannot be empty");
  const nextScope: McpScope = changes.scope === "requirements_only"
    ? "requirements_only"
    : conn.scope === "requirements_only"
      ? "requirements_only"
      : changes.scope || (current.scope as McpScope);
  const nextExcluded = changes.excludedKeys !== undefined
    ? [...new Set(changes.excludedKeys.map((k) => k.trim().slice(0, 200)).filter(Boolean))].slice(0, 200)
    : (current.excludedKeys || []);
  const nextHints = changes.requirementHints !== undefined
    ? changes.requirementHints.map((h) => h.trim().slice(0, 60)).filter(Boolean).slice(0, 15)
    : (current.requirementHints || []);

  const nextVersion = (current.reviewVersion || 1) + 1;
  const expiresAt = new Date(Date.now() + env.MCP_TASK_TTL_HOURS * 60 * 60 * 1000);

  if (current.activeSnapshotId) {
    await McpTaskSnapshot.updateOne({ snapshotId: current.activeSnapshotId }, { $set: { status: "superseded" } });
  }

  const snap = await buildDraftSnapshot({
    projectId,
    taskId: current.taskId,
    taskRequestObjectId: current._id,
    connectionId: current.connectionId,
    userId,
    task: nextTask,
    requirementHints: nextHints,
    scope: nextScope,
    reviewVersion: nextVersion,
    excludedKeys: nextExcluded,
    expiresAt
  });

  current.task = nextTask;
  current.scope = nextScope;
  current.excludedKeys = nextExcluded;
  current.requirementHints = nextHints;
  current.reviewVersion = nextVersion;
  current.activeSnapshotId = snap.snapshotId;
  current.status = "pending_review";
  current.statusReason = "";
  current.approvedByUserId = null;
  current.approvedAt = null;
  current.warnings = snap.warnings || [];
  current.expiresAt = expiresAt;
  current.reviewExpiresAt = expiresAt;
  await current.save();

  emitProjectEvent(projectId, "mcp_updated", { kind: "task_revised", taskId: current.taskId, reviewVersion: nextVersion });
  return { task: current.toObject(), snapshot: snap };
}

export async function approveTaskByHuman(projectId: string, userId: string, taskId: string, expectedReviewVersion: number) {
  await assertHumanProjectAccess(projectId, userId);
  const task = await McpTaskRequest.findOne({ taskId, projectId });
  if (!task) throw new HttpError(404, "Task context request not found");
  if (task.expiresAt.getTime() <= Date.now()) {
    task.status = "expired";
    task.statusReason = "TASK_EXPIRED";
    await task.save();
    throw new HttpError(410, "Task request expired. Create a new preview.");
  }
  if ((task.reviewVersion || 1) !== expectedReviewVersion) {
    throw new HttpError(409, "Preview was updated. Reload and review the latest version before approving.");
  }
  if (task.status !== "pending_review") {
    throw new HttpError(409, `Only pending previews can be approved (current status: ${task.status}).`);
  }
  const conn = await McpConnection.findOne({ _id: task.connectionId, projectId, status: "active" }).lean();
  if (!conn || new Date(conn.expiresAt).getTime() <= Date.now()) {
    throw new HttpError(409, "Connection is revoked or expired. Reconnect before approving.");
  }
  if (!task.activeSnapshotId) throw new HttpError(409, "No preview snapshot is ready yet.");

  const now = new Date();
  const snap = await McpTaskSnapshot.findOneAndUpdate(
    { snapshotId: task.activeSnapshotId, taskId: task.taskId, reviewVersion: expectedReviewVersion, status: "draft" },
    { $set: { status: "approved", approvedByUserId: new mongoose.Types.ObjectId(userId), approvedAt: now, expiresAt: task.expiresAt } },
    { returnDocument: "after" }
  ).lean();
  if (!snap) throw new HttpError(409, "Snapshot changed before approval completed. Reload and try again.");

  const updated = await McpTaskRequest.findOneAndUpdate(
    { _id: task._id, status: "pending_review", reviewVersion: expectedReviewVersion },
    { $set: { status: "approved", statusReason: "", approvedByUserId: new mongoose.Types.ObjectId(userId), approvedAt: now } },
    { returnDocument: "after" }
  ).lean();
  if (!updated) {
    await McpTaskSnapshot.updateOne({ snapshotId: snap.snapshotId }, { $set: { status: "superseded" } });
    throw new HttpError(409, "Task status changed concurrently. Reload and try again.");
  }

  emitProjectEvent(projectId, "mcp_updated", { kind: "task_approved", taskId });
  return { task: updated, snapshot: snap };
}

export async function transitionTaskByHuman(
  projectId: string,
  userId: string,
  taskId: string,
  nextStatus: "rejected" | "cancelled",
  reason = ""
) {
  await assertHumanProjectAccess(projectId, userId);
  const task = await McpTaskRequest.findOneAndUpdate(
    { taskId, projectId, status: { $in: ["preparing", "pending_review", "approved", "stale"] } },
    { $set: { status: nextStatus, statusReason: reason.trim().slice(0, 300) || (nextStatus === "rejected" ? "REJECTED" : "CANCELLED") } },
    { returnDocument: "after" }
  ).lean();
  if (!task) throw new HttpError(404, "Task request not found or already closed");
  await McpTaskSnapshot.updateMany(
    { taskId, status: { $in: ["draft", "approved"] } },
    { $set: { status: "revoked" } }
  );
  emitProjectEvent(projectId, "mcp_updated", { kind: `task_${nextStatus}`, taskId });
  return task;
}

export async function listTasksForProject(projectId: string, userId: string) {
  await assertHumanProjectAccess(projectId, userId);
  const [tasks, connections] = await Promise.all([
    McpTaskRequest.find({ projectId }).sort({ updatedAt: -1 }).limit(50).lean(),
    McpConnection.find({ projectId }).select("name clientType profileName status scope").lean()
  ]);
  const connMap = new Map(connections.map((c) => [String(c._id), c]));
  const now = Date.now();
  return tasks.map((t) => {
    const c = connMap.get(String(t.connectionId));
    const effectiveStatus = (t.status === "pending_review" || t.status === "approved") && new Date(t.expiresAt).getTime() <= now
      ? "expired"
      : t.status;
    return {
      id: String(t._id),
      taskId: t.taskId,
      connectionId: String(t.connectionId),
      connectionName: c?.name || "Removed connection",
      clientType: c?.clientType || "other",
      initiatedBy: t.initiatedBy,
      task: t.task,
      scope: t.scope,
      status: effectiveStatus,
      statusReason: t.statusReason,
      reviewVersion: t.reviewVersion || 1,
      activeSnapshotId: t.activeSnapshotId,
      warnings: t.warnings || [],
      expiresAt: t.expiresAt,
      approvedAt: t.approvedAt,
      lastRetrievedAt: t.lastRetrievedAt,
      retrievalCount: t.retrievalCount || 0,
      associatedVsCodeSessionId: t.associatedVsCodeSessionId || null,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt
    };
  });
}

export async function getTaskDetailForHuman(projectId: string, userId: string, taskId: string) {
  await assertHumanProjectAccess(projectId, userId);
  const task = await McpTaskRequest.findOne({ taskId, projectId }).lean();
  if (!task) throw new HttpError(404, "Task context request not found");
  const [conn, snapshot, audits, vsCodeSessions] = await Promise.all([
    McpConnection.findById(task.connectionId).select("-tokenHash").lean(),
    task.activeSnapshotId ? McpTaskSnapshot.findOne({ snapshotId: task.activeSnapshotId }).lean() : Promise.resolve(null),
    McpToolAudit.find({ projectId, taskId }).sort({ createdAt: -1 }).limit(30).lean(),
    WorkspaceSession.find({ projectId }).sort({ lastHeartbeatAt: -1 }).limit(10).select("sessionKey userName repoFullName branch status lastHeartbeatAt").lean()
  ]);
  const effectiveStatus = (task.status === "pending_review" || task.status === "approved") && new Date(task.expiresAt).getTime() <= Date.now()
    ? "expired"
    : task.status;
  return {
    task: { ...task, status: effectiveStatus },
    connection: conn ? { ...conn, id: String(conn._id) } : null,
    snapshot,
    audits,
    vsCodeSessions,
    reviewUrl: safeReviewUrl(projectId, taskId)
  };
}

export async function associateVsCodeSession(projectId: string, userId: string, taskId: string, sessionKey: string) {
  await assertHumanProjectAccess(projectId, userId);
  const [task, vsSession] = await Promise.all([
    McpTaskRequest.findOne({ taskId, projectId }),
    WorkspaceSession.findOne({ projectId, sessionKey }).lean()
  ]);
  if (!task) throw new HttpError(404, "Task request not found");
  if (!vsSession) throw new HttpError(404, "VS Code session not found in this project");
  task.associatedVsCodeSessionId = vsSession.sessionKey;
  await task.save();
  return { taskId: task.taskId, associatedVsCodeSessionId: vsSession.sessionKey };
}

export async function getActivityForProject(projectId: string, userId: string) {
  await assertHumanProjectAccess(projectId, userId);
  const [sessions, audits, connections] = await Promise.all([
    McpAgentSession.find({ projectId }).sort({ lastActivityAt: -1 }).limit(50).lean(),
    McpToolAudit.find({ projectId }).sort({ createdAt: -1 }).limit(100).lean(),
    McpConnection.find({ projectId }).select("name clientType profileName status").lean()
  ]);
  const connMap = new Map(connections.map((c) => [String(c._id), c]));
  const now = Date.now();
  return {
    sessions: sessions.map((s) => {
      const conn = connMap.get(String(s.connectionId));
      const expired = new Date(s.expiresAt).getTime() <= now;
      const idle = s.status === "active" && now - new Date(s.lastActivityAt).getTime() > 15 * 60 * 1000;
      return {
        sessionId: s.sessionId,
        connectionId: String(s.connectionId),
        connectionName: conn?.name || "Removed",
        clientType: conn?.clientType || "other",
        clientLabel: s.clientLabel,
        status: s.status === "revoked" ? "revoked" : s.status === "closed" ? "closed" : expired ? "expired" : idle ? "idle" : s.status,
        startedAt: s.startedAt,
        lastActivityAt: s.lastActivityAt,
        lastSuccessfulToolAt: s.lastSuccessfulToolAt,
        lastToolName: s.lastToolName
      };
    }),
    audits: audits.map((a) => ({
      id: String(a._id),
      connectionId: String(a.connectionId),
      connectionName: connMap.get(String(a.connectionId))?.name || "Removed",
      sessionId: a.sessionId,
      taskId: a.taskId,
      snapshotId: a.snapshotId,
      toolName: a.toolName,
      outcome: a.outcome,
      reasonCode: a.reasonCode,
      latencyMs: a.latencyMs,
      releasedCounts: a.releasedCounts,
      createdAt: a.createdAt
    }))
  };
}

export async function verifyApprovedSnapshotForAgent(auth: AuthenticatedMcp, taskId: string): Promise<
  | { ok: true; task: Record<string, any>; snapshot: Record<string, any> }
  | { ok: false; code: "NOT_FOUND" | "APPROVAL_REQUIRED" | "REJECTED" | "TASK_EXPIRED" | "CONTEXT_STALE" | "ACCESS_REVOKED"; message: string; status: string }
> {
  const task = await McpTaskRequest.findOne({
    taskId,
    projectId: auth.projectId,
    connectionId: auth.connectionId
  }).lean();
  if (!task) {
    return { ok: false, code: "NOT_FOUND", message: "Task not found for this project connection.", status: "not_found" };
  }
  if (task.status === "revoked") {
    return { ok: false, code: "ACCESS_REVOKED", message: "Access to this task context has been revoked.", status: "revoked" };
  }
  if (task.status === "rejected" || task.status === "cancelled") {
    return { ok: false, code: "REJECTED", message: `Task context request was ${task.status}. Create a new request for human review.`, status: task.status };
  }
  if (task.status === "expired" || new Date(task.expiresAt).getTime() <= Date.now()) {
    await McpTaskRequest.updateOne({ _id: task._id }, { $set: { status: "expired", statusReason: "TASK_EXPIRED" } });
    return { ok: false, code: "TASK_EXPIRED", message: "This task approval has expired. Request fresh context for review.", status: "expired" };
  }
  if (task.status !== "approved" || !task.activeSnapshotId) {
    return { ok: false, code: "APPROVAL_REQUIRED", message: "Human approval in Aether is required before this context can be retrieved.", status: task.status };
  }

  const snapshot = await McpTaskSnapshot.findOne({
    snapshotId: task.activeSnapshotId,
    taskId: task.taskId,
    projectId: auth.projectId,
    connectionId: auth.connectionId
  }).lean();
  if (!snapshot || snapshot.status !== "approved" || snapshot.reviewVersion !== task.reviewVersion) {
    return { ok: false, code: "CONTEXT_STALE", message: "Approved context snapshot is superseded or unavailable. Request a fresh review.", status: "stale" };
  }
  if (new Date(snapshot.expiresAt).getTime() <= Date.now()) {
    await McpTaskSnapshot.updateOne({ _id: snapshot._id }, { $set: { status: "expired" } });
    await McpTaskRequest.updateOne({ _id: task._id }, { $set: { status: "expired", statusReason: "TASK_EXPIRED" } });
    return { ok: false, code: "TASK_EXPIRED", message: "Approved snapshot expired. Request fresh context.", status: "expired" };
  }

  const fp = (snapshot.sourceFingerprints || {}) as {
    reqVersions?: Record<string, number>;
    docVersions?: Record<string, number>;
    commitSha?: string;
    traceHash?: string;
  };
  const reqEntries = Object.entries(fp.reqVersions || {});
  if (reqEntries.length) {
    const liveReqs = await Requirement.find({
      projectId: auth.projectId,
      _id: { $in: reqEntries.map(([id]) => id) }
    }).select("status version").lean();
    const liveMap = new Map(liveReqs.map((r) => [String(r._id), r]));
    for (const [id, frozenVer] of reqEntries) {
      const cur = liveMap.get(id);
      if (!cur || cur.status !== "accepted" || (cur.version || 1) !== frozenVer) {
        await McpTaskSnapshot.updateOne({ _id: snapshot._id }, { $set: { status: "stale" } });
        await McpTaskRequest.updateOne({ _id: task._id }, { $set: { status: "stale", statusReason: "REQUIREMENT_CHANGED" } });
        return { ok: false, code: "CONTEXT_STALE", message: "One or more approved requirements changed or were unapproved. Rebuild preview and re-approve in Aether.", status: "stale" };
      }
    }
  }

  const docEntries = Object.entries(fp.docVersions || {});
  if (docEntries.length) {
    const liveDocs = await DocumentModel.find({
      projectId: auth.projectId,
      _id: { $in: docEntries.map(([id]) => id) }
    }).select("version").lean();
    const liveDocMap = new Map(liveDocs.map((d) => [String(d._id), d.version || 1]));
    for (const [id, frozenVer] of docEntries) {
      if (liveDocMap.get(id) !== frozenVer) {
        await McpTaskSnapshot.updateOne({ _id: snapshot._id }, { $set: { status: "stale" } });
        await McpTaskRequest.updateOne({ _id: task._id }, { $set: { status: "stale", statusReason: "DOCUMENT_VERSION_CHANGED" } });
        return { ok: false, code: "CONTEXT_STALE", message: "A source document changed version since approval. Rebuild preview and re-approve in Aether.", status: "stale" };
      }
    }
  }

  if (snapshot.scope === "requirements_and_code" && snapshot.repository) {
    const gh = await GitHubConnection.findOne({ projectId: auth.projectId })
      .select("accessStatus fullName selectedBranch analysis.snapshot.commitSha analysis.traces")
      .lean();
    if (!gh || gh.accessStatus === "revoked" || gh.fullName !== snapshot.repository || gh.selectedBranch !== snapshot.branch) {
      await McpTaskSnapshot.updateOne({ _id: snapshot._id }, { $set: { status: "stale" } });
      await McpTaskRequest.updateOne({ _id: task._id }, { $set: { status: "stale", statusReason: "REPOSITORY_CHANGED_OR_REVOKED" } });
      return { ok: false, code: "CONTEXT_STALE", message: "Repository access or branch changed since approval. Rebuild preview and re-approve in Aether.", status: "stale" };
    }
    const analysis = gh.analysis as { snapshot?: { commitSha?: string }; traces?: TraceItem[] } | undefined;
    const currentSha = analysis?.snapshot?.commitSha || "";
    if ((fp.commitSha || "") !== currentSha) {
      await McpTaskSnapshot.updateOne({ _id: snapshot._id }, { $set: { status: "stale" } });
      await McpTaskRequest.updateOne({ _id: task._id }, { $set: { status: "stale", statusReason: "CODE_REVISION_CHANGED" } });
      return { ok: false, code: "CONTEXT_STALE", message: "Analyzed code revision changed since approval. Rebuild preview and re-approve in Aether.", status: "stale" };
    }
    const reqIdSet = new Set((snapshot.requirements || []).map((r: { id?: string }) => String(r.id || "")));
    const reqNameSet = new Set((snapshot.requirements || []).map((r: { requirementId?: string }) => String(r.requirementId || "")));
    const relevantAccepted = (analysis?.traces || []).filter(
      (t) => t.status === "accepted" && !t.stale && (reqIdSet.has(t.requirementId) || reqNameSet.has(t.requirementName))
    );
    if (fp.traceHash && fingerprintTraces(relevantAccepted) !== fp.traceHash) {
      await McpTaskSnapshot.updateOne({ _id: snapshot._id }, { $set: { status: "stale" } });
      await McpTaskRequest.updateOne({ _id: task._id }, { $set: { status: "stale", statusReason: "TRACE_DECISIONS_CHANGED" } });
      return { ok: false, code: "CONTEXT_STALE", message: "Trace link decisions changed since approval. Rebuild preview and re-approve in Aether.", status: "stale" };
    }
  }

  return { ok: true, task, snapshot };
}

export async function recordMcpAudit(entry: {
  projectId: string;
  connectionId: string;
  sessionId?: string | undefined;
  taskId?: string | undefined;
  snapshotId?: string | undefined;
  toolName: string;
  outcome: "ok" | "approval_required" | "rejected" | "stale" | "expired" | "revoked" | "no_evidence" | "invalid_input" | "rate_limited" | "not_found" | "service_unavailable" | "error";
  reasonCode?: string | undefined;
  latencyMs: number;
  releasedCounts?: {
    requirements?: number;
    rules?: number;
    excerpts?: number;
    files?: number;
    symbols?: number;
    traces?: number;
  } | undefined;
}) {
  await McpToolAudit.create({
    projectId: entry.projectId,
    connectionId: entry.connectionId,
    sessionId: entry.sessionId || "",
    taskId: entry.taskId || "",
    snapshotId: entry.snapshotId || "",
    toolName: entry.toolName,
    outcome: entry.outcome,
    reasonCode: entry.reasonCode || "",
    latencyMs: entry.latencyMs,
    releasedCounts: {
      requirements: entry.releasedCounts?.requirements || 0,
      rules: entry.releasedCounts?.rules || 0,
      excerpts: entry.releasedCounts?.excerpts || 0,
      files: entry.releasedCounts?.files || 0,
      symbols: entry.releasedCounts?.symbols || 0,
      traces: entry.releasedCounts?.traces || 0
    }
  }).catch(() => undefined);

  if (entry.outcome === "ok") {
    const now = new Date();
    await McpConnection.updateOne(
      { _id: entry.connectionId },
      { $set: { lastUsedAt: now, lastSuccessfulToolAt: now } }
    ).catch(() => undefined);
    if (entry.sessionId) {
      await McpAgentSession.updateOne(
        { sessionId: entry.sessionId, connectionId: entry.connectionId },
        { $set: { lastActivityAt: now, lastSuccessfulToolAt: now, lastToolName: entry.toolName, status: "active" } }
      ).catch(() => undefined);
    }
    if (entry.taskId && entry.snapshotId) {
      await McpTaskRequest.updateOne(
        { taskId: entry.taskId, connectionId: entry.connectionId },
        { $set: { lastRetrievedAt: now }, $inc: { retrievalCount: 1 } }
      ).catch(() => undefined);
    }
  }
}
