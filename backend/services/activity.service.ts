import { createHash, randomBytes } from "node:crypto";
import path from "node:path";
import Project from "../models/Project.js";
import ProjectMember from "../models/ProjectMember.js";
import Requirement from "../models/Requirement.js";
import User from "../models/User.js";
import { GitHubConnection } from "../models/GitHub.js";
import { DevActivity, EditorPairingCode, WorkspaceSession } from "../models/DevActivity.js";
import { makeToken, publicUser } from "./auth.service.js";
import { requireProjectAccess } from "./github.service.js";
import { emitProjectEvent } from "./job.service.js";
import { redactString } from "../utils/logger.js";
import { HttpError } from "../utils/http-error.js";

export type ActivityEventType = "created" | "modified" | "deleted" | "renamed" | "branch_changed";

export type TraceLike = {
  requirementId: string;
  requirementName: string;
  nodePath?: string;
  nodeName: string;
  confidence: number;
  evidence?: string[];
  status?: "pending_review" | "accepted" | "rejected";
};

export type RequirementLike = {
  _id: unknown;
  requirementId: string;
  description: string;
};

export type RelatedRequirementMatch = {
  requirementId: string;
  requirementName: string;
  description: string;
  matchSource: "trace_accepted" | "trace_pending" | "keyword";
  confidence: number;
  evidence: string[];
};

const commonWords = new Set([
  "shall", "should", "must", "with", "from", "that", "this", "will", "have", "into", "when", "then",
  "user", "users", "system", "application", "provide", "allow", "able", "function", "class", "service",
  "requirement", "return", "const", "export", "import", "async", "await", "value", "error", "index",
  "pages", "components", "routes", "utils", "backend", "frontend"
]);

const ignoredDirs = new Set([
  "node_modules", "dist", "build", ".next", "out", "coverage", ".git", "vendor",
  ".venv", "venv", "__pycache__", "target", ".gradle", ".idea", "generated", "secrets", ".ssh"
]);

function normalizeToken(word: string): string {
  if (word.length > 5 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function tokenize(text: string): Set<string> {
  const words = text
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .match(/[a-z0-9]+/g) || [];
  return new Set(
    words
      .filter((word) => word.length >= 5 && !commonWords.has(word))
      .map(normalizeToken)
  );
}

export function normalizeRelativePath(raw: string): string {
  const replaced = raw.trim().replaceAll("\\", "/").replace(/^\.?\//, "");
  if (!replaced || replaced.length > 500 || /[\x00-\x1f\x7f]/.test(replaced)) return "";
  const normalized = path.posix.normalize(replaced);
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    return "";
  }
  return normalized;
}

export function isIgnoredActivityPath(filePath: string): boolean {
  const normalized = normalizeRelativePath(filePath);
  if (!normalized) return true;
  const parts = normalized.toLowerCase().split("/");
  if (parts.some((part) => ignoredDirs.has(part))) return true;
  if (parts.some((part) => /^(?:secrets?|credentials?|\.env.*)$/.test(part))) return true;
  const name = parts.at(-1) || "";
  if (name.startsWith(".")) return true;
  return /(?:secret|credential|password|private.?key|\.pem$|\.key$|\.p12$|\.lock$|\.min\.|\.generated\.|\.map$|package-lock|yarn\.lock|pnpm-lock|poetry\.lock|composer\.lock)/i.test(name);
}

export function parseGitRemoteRepo(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;
  const httpsMatch = /^https?:\/\/(?:[^@/\s]+@)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (httpsMatch) return `${httpsMatch[1]}/${httpsMatch[2]}`;
  const sshMatch = /^(?:ssh:\/\/)?git@github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2]}`;
  return null;
}

export function extractChangedSymbols(diffText: string): string[] {
  const symbols = new Set<string>();
  const lines = diffText.split(/\r?\n/);
  const patterns = [
    /^\+\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^\+\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function\b)/,
    /^\+\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /^\+\s*def\s+([A-Za-z_][\w]*)\s*\(/,
    /^\+\s*(?:public|private|protected)?\s*(?:static\s+)?(?:final\s+)?[\w<>\[\]]+\s+([A-Za-z_$][\w$]*)\s*\([^;]*\)\s*\{/,
    /^\+\s*(?:router|app)\.(get|post|put|patch|delete)\(\s*["']([^"']+)["']/i
  ];
  for (const line of lines) {
    if (!line.startsWith("+") || line.startsWith("+++")) continue;
    for (const pattern of patterns) {
      const match = pattern.exec(line);
      if (!match) continue;
      if (match[2]) symbols.add(`${match[1]!.toUpperCase()} ${match[2]}`);
      else if (match[1]) symbols.add(match[1]);
      if (symbols.size >= 20) return [...symbols];
      break;
    }
  }
  return [...symbols];
}

export function mapChangedFileToRequirements(input: {
  filePath: string;
  changedSymbols: string[];
  diffText: string;
  traces: TraceLike[];
  requirements: RequirementLike[];
}): RelatedRequirementMatch[] {
  const normalizedFile = normalizeRelativePath(input.filePath).toLowerCase();
  const reqById = new Map(input.requirements.map((req) => [String(req._id), req]));
  const matches = new Map<string, RelatedRequirementMatch>();

  for (const trace of input.traces) {
    if (trace.status === "rejected") continue;
    const req = reqById.get(trace.requirementId);
    if (!req) continue;
    const tracePath = trace.nodePath ? normalizeRelativePath(trace.nodePath).toLowerCase() : "";
    if (!tracePath || tracePath !== normalizedFile) continue;

    const matchSource = trace.status === "accepted" ? "trace_accepted" : "trace_pending";
    const existing = matches.get(trace.requirementId);
    const shouldReplace = !existing
      || (existing.matchSource === "trace_pending" && matchSource === "trace_accepted")
      || (existing.matchSource === matchSource && trace.confidence > existing.confidence);

    if (shouldReplace) {
      matches.set(trace.requirementId, {
        requirementId: trace.requirementId,
        requirementName: trace.requirementName || req.requirementId,
        description: req.description.slice(0, 180),
        matchSource,
        confidence: Math.round(Math.min(1, Math.max(0, trace.confidence)) * 100) / 100,
        evidence: [...new Set([trace.nodeName, ...(trace.evidence || [])])].slice(0, 6)
      });
    }
  }

  const fileTokens = tokenize(`${input.filePath} ${input.changedSymbols.join(" ")} ${input.diffText.slice(0, 2000)}`);
  if (fileTokens.size > 0) {
    for (const req of input.requirements) {
      const reqId = String(req._id);
      if (matches.has(reqId)) continue;
      const reqTokens = tokenize(req.description);
      const overlap = [...reqTokens].filter((word) => fileTokens.has(word));
      if (overlap.length < 1) continue;
      // Require stronger signal for pure keyword fallback unless symbol/path matched directly.
      const pathAndSymbolTokens = tokenize(`${input.filePath} ${input.changedSymbols.join(" ")}`);
      const directHits = overlap.filter((word) => pathAndSymbolTokens.has(word));
      if (directHits.length === 0 && overlap.length < 2) continue;

      const score = Math.min(0.79, 0.45 + directHits.length * 0.14 + Math.max(0, overlap.length - directHits.length) * 0.06);
      matches.set(reqId, {
        requirementId: reqId,
        requirementName: req.requirementId,
        description: req.description.slice(0, 180),
        matchSource: "keyword",
        confidence: Math.round(score * 100) / 100,
        evidence: [...new Set([...directHits, ...overlap])].slice(0, 5)
      });
    }
  }

  const priority = { trace_accepted: 3, trace_pending: 2, keyword: 1 };
  return [...matches.values()]
    .sort((a, b) => priority[b.matchSource] - priority[a.matchSource] || b.confidence - a.confidence)
    .slice(0, 5);
}

export type RepoMatchStatus = "matched" | "mismatch" | "unknown";

export function checkRepoMatch(expectedRepo?: string | null, actualRepo?: string | null): RepoMatchStatus {
  const expected = (expectedRepo || "").trim().toLowerCase();
  const actual = (actualRepo || "").trim().toLowerCase();
  if (!expected || !actual) return "unknown";
  return expected === actual ? "matched" : "mismatch";
}

const SESSION_STALE_MS = 5 * 60 * 1000;
const PAIRING_TTL_MS = 5 * 60 * 1000;

function hashPairingCode(code: string) {
  return createHash("sha256").update(code).digest("hex");
}

export async function createEditorPairingCode(projectId: string, userId: string) {
  await requireProjectAccess(projectId, userId);
  const code = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
  await EditorPairingCode.create({
    codeHash: hashPairingCode(code),
    userId,
    projectId,
    expiresAt
  });
  return { code, expiresAt };
}

export async function exchangeEditorPairingCode(code: string) {
  if (!/^[A-Za-z0-9_-]{32,64}$/.test(code)) {
    throw new HttpError(400, "Invalid pairing code");
  }
  const pairing = await EditorPairingCode.findOneAndDelete({
    codeHash: hashPairingCode(code),
    expiresAt: { $gt: new Date() }
  }).lean();
  if (!pairing) throw new HttpError(401, "Pairing link expired or already used. Click 'Connect in VS Code' again.");

  const user = await User.findById(pairing.userId).lean();
  if (!user || !user.isActive) throw new HttpError(401, "User account is unavailable");

  const projectId = String(pairing.projectId);
  await requireProjectAccess(projectId, String(user._id));
  const [project, conn] = await Promise.all([
    Project.findById(projectId).select("name description status").lean(),
    GitHubConnection.findOne({ projectId }).select("fullName selectedBranch").lean()
  ]);
  if (!project) throw new HttpError(404, "Project not found");

  return {
    token: makeToken(String(user._id)),
    user: publicUser(user),
    project: {
      projectId,
      name: project.name,
      description: project.description || "",
      status: project.status,
      repository: conn?.fullName || null,
      branch: conn?.selectedBranch || null,
      matched: true
    }
  };
}

export async function listMatchableProjects(userId: string, repoQuery = "") {
  const memberships = await ProjectMember.find({ userId }).lean();
  const projectIds = memberships.map((item) => item.projectId);
  const [projects, connections] = await Promise.all([
    Project.find({ _id: { $in: projectIds } }).select("name description status updatedAt").lean(),
    GitHubConnection.find({ projectId: { $in: projectIds } }).select("projectId fullName selectedBranch htmlUrl").lean()
  ]);
  const connByProject = new Map(connections.map((conn) => [String(conn.projectId), conn]));
  const targetRepo = repoQuery.trim().toLowerCase();

  return projects.map((project) => {
    const conn = connByProject.get(String(project._id));
    const matched = Boolean(targetRepo && conn?.fullName && conn.fullName.toLowerCase() === targetRepo);
    return {
      projectId: String(project._id),
      name: project.name,
      description: project.description || "",
      status: project.status,
      repository: conn?.fullName || null,
      branch: conn?.selectedBranch || null,
      matched
    };
  }).sort((a, b) => Number(b.matched) - Number(a.matched) || a.name.localeCompare(b.name));
}

async function resolveUserName(userId: string) {
  const user = await User.findById(userId).select("name email").lean();
  return user?.name || user?.email || "Developer";
}

export async function upsertWorkspaceSession(projectId: string, userId: string, input: {
  sessionKey: string;
  repoFullName?: string | undefined;
  branch?: string | undefined;
  editorVersion?: string | undefined;
  extensionVersion?: string | undefined;
}) {
  await requireProjectAccess(projectId, userId);
  const userName = await resolveUserName(userId);
  const now = new Date();
  const session = await WorkspaceSession.findOneAndUpdate(
    { projectId, sessionKey: input.sessionKey },
    {
      $set: {
        userId,
        userName,
        repoFullName: input.repoFullName || "",
        branch: input.branch || "",
        editorVersion: input.editorVersion || "",
        extensionVersion: input.extensionVersion || "0.1.0",
        status: "active",
        lastHeartbeatAt: now
      },
      $setOnInsert: { startedAt: now }
    },
    { upsert: true, returnDocument: "after", runValidators: true }
  ).lean();
  return session;
}

export async function closeWorkspaceSession(projectId: string, userId: string, sessionKey: string) {
  await requireProjectAccess(projectId, userId);
  const updated = await WorkspaceSession.findOneAndUpdate(
    { projectId, sessionKey, userId },
    { $set: { status: "disconnected", lastHeartbeatAt: new Date() } },
    { returnDocument: "after" }
  ).lean();
  return { disconnected: Boolean(updated) };
}

export async function recordActivityEvents(projectId: string, userId: string, input: {
  sessionKey?: string | undefined;
  repoFullName?: string | undefined;
  branch?: string | undefined;
  events: Array<{
    eventId?: string | undefined;
    eventType: ActivityEventType;
    filePath: string;
    previousPath?: string | undefined;
    language?: string | undefined;
    addedLines?: number | undefined;
    removedLines?: number | undefined;
    hunks?: string | undefined;
    changedSymbols?: string[] | undefined;
    occurredAt?: string | undefined;
  }>;
}) {
  await requireProjectAccess(projectId, userId);
  const userName = await resolveUserName(userId);
  const [connection, requirements] = await Promise.all([
    GitHubConnection.findOne({ projectId }).select("analysis.traces fullName selectedBranch").lean(),
    Requirement.find({ projectId, status: "accepted" }).select("requirementId description").lean()
  ]);

  const traces = ((connection?.analysis as { traces?: TraceLike[] } | undefined)?.traces || []) as TraceLike[];
  const now = new Date();

  if (input.sessionKey) {
    await WorkspaceSession.findOneAndUpdate(
      { projectId, sessionKey: input.sessionKey },
      {
        $set: {
          userId,
          userName,
          repoFullName: input.repoFullName || connection?.fullName || "",
          branch: input.branch || connection?.selectedBranch || "",
          status: "active",
          lastHeartbeatAt: now
        },
        $setOnInsert: { startedAt: now }
      },
      { upsert: true }
    );
  }

  let ignoredCount = 0;
  let deduplicatedCount = 0;
  const docsToInsert = [];

  for (const event of input.events) {
    const filePath = event.eventType === "branch_changed"
      ? (event.filePath.slice(0, 255) || "branch")
      : normalizeRelativePath(event.filePath);
    if (!filePath || (event.eventType !== "branch_changed" && isIgnoredActivityPath(filePath))) {
      ignoredCount++;
      continue;
    }
    if (event.eventId) {
      const exists = await DevActivity.exists({ projectId, eventId: event.eventId });
      if (exists) {
        deduplicatedCount++;
        continue;
      }
    }
    const previousPath = event.previousPath ? normalizeRelativePath(event.previousPath) : "";
    const hunks = redactString((event.hunks || "").slice(0, 4000));
    const detectedSymbols = event.changedSymbols?.length ? event.changedSymbols.slice(0, 20) : extractChangedSymbols(hunks);
    const relatedRequirements = event.eventType === "branch_changed"
      ? []
      : mapChangedFileToRequirements({
          filePath,
          changedSymbols: detectedSymbols,
          diffText: hunks,
          traces,
          requirements: requirements.map((req) => ({ _id: req._id, requirementId: req.requirementId, description: req.description }))
        });
    const parsedTime = event.occurredAt ? new Date(event.occurredAt) : now;
    const occurredAt = Number.isNaN(parsedTime.getTime()) ? now : parsedTime;

    docsToInsert.push({
      projectId,
      eventId: event.eventId || "",
      userId,
      userName,
      sessionKey: input.sessionKey || "",
      eventType: event.eventType,
      filePath,
      previousPath,
      repoFullName: input.repoFullName || connection?.fullName || "",
      branch: input.branch || connection?.selectedBranch || "",
      language: (event.language || "").slice(0, 40),
      diffSummary: {
        addedLines: Math.max(0, Math.min(100000, Math.floor(event.addedLines || 0))),
        removedLines: Math.max(0, Math.min(100000, Math.floor(event.removedLines || 0))),
        hunks
      },
      changedSymbols: detectedSymbols,
      relatedRequirements,
      occurredAt
    });
  }

  const inserted = docsToInsert.length ? await DevActivity.insertMany(docsToInsert, { ordered: false }).catch((err) => {
    if (err?.insertedDocs) return err.insertedDocs;
    throw err;
  }) : [];
  if (inserted.length > 0) {
    emitProjectEvent(projectId, "activity_updated", { count: inserted.length });
  }
  return {
    recorded: inserted.length,
    ignored: ignoredCount,
    deduplicated: deduplicatedCount,
    events: inserted.map((doc: Record<string, any>) => ({
      id: String(doc._id),
      eventType: doc.eventType,
      filePath: doc.filePath,
      relatedRequirements: doc.relatedRequirements
    }))
  };
}

export async function revokeWorkspaceSession(projectId: string, userId: string, sessionId: string) {
  await requireProjectAccess(projectId, userId, true);
  const removed = await WorkspaceSession.findOneAndUpdate(
    { _id: sessionId, projectId },
    { $set: { status: "disconnected", lastHeartbeatAt: new Date() } },
    { returnDocument: "after" }
  ).lean();
  if (!removed) throw new HttpError(404, "Session not found");
  return { revoked: true, sessionId };
}

export async function getProjectActivity(projectId: string, userId: string, options: {
  limit?: number | undefined;
  eventType?: string | undefined;
  requirementId?: string | undefined;
  file?: string | undefined;
} = {}) {
  await requireProjectAccess(projectId, userId);
  const limit = Math.min(100, Math.max(1, options.limit || 40));
  const filter: Record<string, unknown> = { projectId };
  if (options.eventType && ["created", "modified", "deleted", "renamed"].includes(options.eventType)) {
    filter.eventType = options.eventType;
  }
  if (options.requirementId) {
    filter["relatedRequirements.requirementId"] = options.requirementId;
  }
  if (options.file) {
    const escaped = options.file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.filePath = { $regex: escaped, $options: "i" };
  }

  const [sessions, events, allEventsForSummary, connection] = await Promise.all([
    WorkspaceSession.find({ projectId }).sort({ lastHeartbeatAt: -1 }).limit(20).lean(),
    DevActivity.find(filter).sort({ occurredAt: -1 }).limit(limit).lean(),
    DevActivity.find({ projectId }).sort({ occurredAt: -1 }).limit(200).select("eventType filePath relatedRequirements occurredAt").lean(),
    GitHubConnection.findOne({ projectId }).select("fullName selectedBranch").lean()
  ]);

  const expectedRepository = connection?.fullName || null;
  const nowMs = Date.now();
  const formattedSessions = sessions.map((session) => {
    const ageMs = nowMs - new Date(session.lastHeartbeatAt).getTime();
    const isLive = session.status === "active" && ageMs <= SESSION_STALE_MS;
    return {
      id: String(session._id),
      sessionKey: session.sessionKey,
      userName: session.userName,
      repoFullName: session.repoFullName,
      branch: session.branch,
      editorVersion: session.editorVersion,
      extensionVersion: session.extensionVersion,
      status: session.status === "disconnected" ? "disconnected" : isLive ? "active" : "stale",
      repoMatch: checkRepoMatch(expectedRepository, session.repoFullName),
      startedAt: session.startedAt,
      lastHeartbeatAt: session.lastHeartbeatAt
    };
  });

  const files = new Set<string>();
  const impacted = new Map<string, { requirementId: string; requirementName: string; description: string; eventCount: number; files: Set<string>; lastTouchedAt: Date; matchSource: string }>();
  const counts = { created: 0, modified: 0, deleted: 0, renamed: 0, branch_changed: 0 };

  for (const item of allEventsForSummary) {
    files.add(item.filePath);
    if (item.eventType in counts) counts[item.eventType as ActivityEventType]++;
    for (const rel of item.relatedRequirements || []) {
      const existing = impacted.get(rel.requirementId);
      if (existing) {
        existing.eventCount++;
        existing.files.add(item.filePath);
        if (new Date(item.occurredAt) > existing.lastTouchedAt) existing.lastTouchedAt = new Date(item.occurredAt);
        if (rel.matchSource === "trace_accepted") existing.matchSource = "trace_accepted";
      } else {
        impacted.set(rel.requirementId, {
          requirementId: rel.requirementId,
          requirementName: rel.requirementName,
          description: rel.description || "",
          eventCount: 1,
          files: new Set([item.filePath]),
          lastTouchedAt: new Date(item.occurredAt),
          matchSource: rel.matchSource
        });
      }
    }
  }

  return {
    expectedRepository,
    sessions: formattedSessions,
    events: events.map((event) => ({
      id: String(event._id),
      eventType: event.eventType,
      filePath: event.filePath,
      previousPath: event.previousPath || "",
      repoFullName: event.repoFullName || "",
      branch: event.branch || "",
      language: event.language || "",
      userName: event.userName,
      diffSummary: event.diffSummary || { addedLines: 0, removedLines: 0, hunks: "" },
      changedSymbols: event.changedSymbols || [],
      relatedRequirements: event.relatedRequirements || [],
      occurredAt: event.occurredAt
    })),
    summary: {
      totalEvents: allEventsForSummary.length,
      activeSessions: formattedSessions.filter((s) => s.status === "active").length,
      filesTouched: files.size,
      impactedRequirementsCount: impacted.size,
      ...counts
    },
    impactedRequirements: [...impacted.values()]
      .map((item) => ({
        ...item,
        files: [...item.files].slice(0, 6)
      }))
      .sort((a, b) => b.eventCount - a.eventCount || b.lastTouchedAt.getTime() - a.lastTouchedAt.getTime())
  };
}
