import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import mongoose from "mongoose";
import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import {
  McpAgentSession,
  McpConnection,
  McpPairingRequest,
  McpTaskRequest,
  McpTaskSnapshot,
  type McpClientType,
  type McpScope
} from "../models/Mcp.js";
import Project from "../models/Project.js";
import ProjectMember from "../models/ProjectMember.js";
import User from "../models/User.js";
import { GitHubConnection } from "../models/GitHub.js";
import { HttpError } from "../utils/http-error.js";
import { emitProjectEvent } from "./job.service.js";
import { logger } from "../utils/logger.js";

const MCP_TOKEN_PREFIX = "aether_mcp_";
const PAIRING_TTL_MS = 10 * 60 * 1000;
const SESSION_IDLE_MS = 15 * 60 * 1000;
const SESSION_TTL_MS = 4 * 60 * 60 * 1000;
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type AuthenticatedMcp = {
  connectionId: string;
  projectId: string;
  userId: string;
  name: string;
  profileName: string;
  clientType: McpClientType;
  clientLabel: string;
  scope: McpScope;
  repository: string;
  branch: string;
  expiresAt: Date;
};

declare global {
  namespace Express {
    interface Request {
      mcpAuth?: AuthenticatedMcp;
    }
  }
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
}

function generateUserCode(): string {
  const bytes = randomBytes(8);
  let raw = "";
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length];
  }
  return `AETH-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

export function sanitizeProfileName(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return (cleaned || "default").slice(0, 64);
}

export function mintOpaqueToken(): { rawToken: string; tokenHash: string; tokenPrefix: string } {
  const secret = randomBytes(32).toString("base64url");
  const rawToken = `${MCP_TOKEN_PREFIX}${secret}`;
  return {
    rawToken,
    tokenHash: sha256Hex(rawToken),
    tokenPrefix: `${MCP_TOKEN_PREFIX}${secret.slice(0, 6)}…`
  };
}

export async function assertHumanProjectAccess(projectId: string, userId: string) {
  if (!mongoose.isValidObjectId(projectId)) throw new HttpError(400, "Invalid project ID");
  const [member, project] = await Promise.all([
    ProjectMember.findOne({ projectId, userId }).lean(),
    Project.findById(projectId).select("name description status").lean()
  ]);
  if (!member || !project) throw new HttpError(404, "Project not found");
  return project;
}

export async function getProjectRepoDefaults(projectId: string) {
  const gh = await GitHubConnection.findOne({ projectId })
    .select("fullName selectedBranch accessStatus")
    .lean();
  if (!gh || gh.accessStatus === "revoked") {
    return { repository: "", branch: "" };
  }
  return { repository: gh.fullName || "", branch: gh.selectedBranch || "" };
}

export async function initPairingChallenge(input: {
  projectId: string;
  name: string;
  profileName?: string | undefined;
  clientType: McpClientType;
  clientLabel?: string | undefined;
  scope?: McpScope | undefined;
}) {
  if (!mongoose.isValidObjectId(input.projectId)) {
    throw new HttpError(400, "Invalid project ID");
  }
  const exists = await Project.exists({ _id: input.projectId });
  // Return a generic invalid-project error without leaking metadata.
  if (!exists) throw new HttpError(404, "Project not found");

  const repoDefaults = await getProjectRepoDefaults(input.projectId);
  const scope: McpScope = input.scope === "requirements_only"
    ? "requirements_only"
    : repoDefaults.repository ? "requirements_and_code" : "requirements_only";

  const pairingId = `pair_${randomBytes(12).toString("base64url")}`;
  const pollSecret = randomBytes(32).toString("base64url");
  const userCode = generateUserCode();
  const expiresAt = new Date(Date.now() + PAIRING_TTL_MS);
  const profileName = sanitizeProfileName(input.profileName || `${input.clientType}-${input.name}`);

  await McpPairingRequest.create({
    pairingId,
    userCode,
    challengeHash: sha256Hex(pollSecret),
    projectId: new mongoose.Types.ObjectId(input.projectId),
    name: input.name.trim().slice(0, 80),
    profileName,
    clientType: input.clientType,
    clientLabel: (input.clientLabel || input.clientType).trim().slice(0, 120),
    scope,
    repository: scope === "requirements_and_code" ? repoDefaults.repository : "",
    branch: scope === "requirements_and_code" ? repoDefaults.branch : "",
    status: "pending",
    expiresAt
  });

  const reviewUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/projects/${input.projectId}?view=integrations&tab=agents&pairCode=${encodeURIComponent(userCode)}`;
  return {
    pairingId,
    userCode,
    pollSecret,
    profileName,
    scope,
    expiresAt: expiresAt.toISOString(),
    reviewUrl
  };
}

export async function getPairingByCodeForHuman(projectId: string, userId: string, userCode: string) {
  await assertHumanProjectAccess(projectId, userId);
  const normalized = userCode.trim().toUpperCase();
  const pairing = await McpPairingRequest.findOne({ projectId, userCode: normalized }).lean();
  if (!pairing) throw new HttpError(404, "Pairing request not found or expired");
  if (pairing.expiresAt.getTime() < Date.now() && pairing.status === "pending") {
    await McpPairingRequest.updateOne({ _id: pairing._id }, { $set: { status: "expired" } });
    return { ...pairing, status: "expired" as const };
  }
  return {
    pairingId: pairing.pairingId,
    userCode: pairing.userCode,
    projectId: String(pairing.projectId),
    name: pairing.name,
    profileName: pairing.profileName,
    clientType: pairing.clientType,
    clientLabel: pairing.clientLabel,
    scope: pairing.scope,
    repository: pairing.repository,
    branch: pairing.branch,
    status: pairing.status,
    expiresAt: pairing.expiresAt
  };
}

export async function confirmPairingByHuman(
  projectId: string,
  userId: string,
  userCode: string,
  decision: "approve" | "reject",
  options?: { scope?: McpScope | undefined; name?: string | undefined }
) {
  await assertHumanProjectAccess(projectId, userId);
  const normalized = userCode.trim().toUpperCase();
  const existing = await McpPairingRequest.findOne({ projectId, userCode: normalized });
  if (!existing) throw new HttpError(404, "Pairing request not found or expired");
  if (existing.expiresAt.getTime() < Date.now()) {
    existing.status = "expired";
    await existing.save();
    throw new HttpError(410, "This pairing request expired. Run the pairing command again.");
  }
  if (existing.status !== "pending") {
    throw new HttpError(409, `Pairing request is already ${existing.status}.`);
  }

  if (decision === "reject") {
    existing.status = "rejected";
    existing.approvedByUserId = new mongoose.Types.ObjectId(userId);
    await existing.save();
    return { status: "rejected", userCode: existing.userCode };
  }

  const repoDefaults = await getProjectRepoDefaults(projectId);
  const nextScope: McpScope = options?.scope === "requirements_only"
    ? "requirements_only"
    : existing.scope === "requirements_and_code" && repoDefaults.repository
      ? "requirements_and_code"
      : existing.scope;

  existing.status = "approved";
  existing.approvedByUserId = new mongoose.Types.ObjectId(userId);
  existing.scope = nextScope;
  if (options?.name?.trim()) existing.name = options.name.trim().slice(0, 80);
  existing.repository = nextScope === "requirements_and_code" ? repoDefaults.repository : "";
  existing.branch = nextScope === "requirements_and_code" ? repoDefaults.branch : "";
  await existing.save();

  emitProjectEvent(projectId, "mcp_updated", { kind: "pairing_approved", userCode: existing.userCode });
  return {
    status: "approved",
    userCode: existing.userCode,
    profileName: existing.profileName,
    scope: existing.scope,
    expiresAt: existing.expiresAt
  };
}

export async function claimPairingChallenge(pairingId: string, pollSecret: string) {
  const pairing = await McpPairingRequest.findOne({ pairingId }).lean();
  if (!pairing) throw new HttpError(404, "Pairing request not found or expired");
  if (!constantTimeHexEqual(sha256Hex(pollSecret), pairing.challengeHash)) {
    throw new HttpError(401, "Invalid pairing secret");
  }
  if (pairing.expiresAt.getTime() < Date.now()) {
    await McpPairingRequest.updateOne({ _id: pairing._id, status: { $in: ["pending", "approved"] } }, { $set: { status: "expired" } });
    return { status: "expired" as const };
  }
  if (pairing.status === "pending") return { status: "pending" as const, expiresAt: pairing.expiresAt.toISOString() };
  if (pairing.status === "rejected") return { status: "rejected" as const };
  if (pairing.status === "consumed") return { status: "consumed" as const };
  if (pairing.status !== "approved" || !pairing.approvedByUserId) return { status: pairing.status };

  // Atomically consume so a challenge can never be replayed twice.
  const consumed = await McpPairingRequest.findOneAndUpdate(
    { _id: pairing._id, status: "approved", expiresAt: { $gt: new Date() } },
    { $set: { status: "consumed" } },
    { returnDocument: "after" }
  );
  if (!consumed || !consumed.approvedByUserId) {
    return { status: "consumed" as const };
  }

  const { rawToken, tokenHash, tokenPrefix } = mintOpaqueToken();
  const expiresAt = new Date(Date.now() + env.MCP_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
  const now = new Date();
  const connection = await McpConnection.create({
    projectId: consumed.projectId,
    userId: consumed.approvedByUserId,
    name: consumed.name,
    profileName: consumed.profileName,
    clientType: consumed.clientType,
    clientLabel: consumed.clientLabel,
    scope: consumed.scope,
    repository: consumed.repository,
    branch: consumed.branch,
    tokenHash,
    tokenPrefix,
    status: "active",
    pairedAt: now,
    expiresAt
  });

  await McpPairingRequest.updateOne({ _id: consumed._id }, { $set: { connectionId: connection._id } });
  emitProjectEvent(String(connection.projectId), "mcp_updated", { kind: "connection_paired", connectionId: String(connection._id) });
  logger.info("mcp_connection_paired", {
    projectId: String(connection.projectId),
    connectionId: String(connection._id),
    clientType: connection.clientType,
    scope: connection.scope
  });

  return {
    status: "connected" as const,
    token: rawToken,
    connection: {
      id: String(connection._id),
      projectId: String(connection.projectId),
      name: connection.name,
      profileName: connection.profileName,
      clientType: connection.clientType,
      scope: connection.scope,
      repository: connection.repository || null,
      branch: connection.branch || null,
      expiresAt: connection.expiresAt.toISOString()
    }
  };
}

export async function createConnectionDraft(
  projectId: string,
  userId: string,
  input: {
    name: string;
    profileName?: string | undefined;
    clientType: McpClientType;
    scope: McpScope;
  }
) {
  await assertHumanProjectAccess(projectId, userId);
  const repoDefaults = await getProjectRepoDefaults(projectId);
  const effectiveScope: McpScope = input.scope === "requirements_and_code" && repoDefaults.repository
    ? "requirements_and_code"
    : "requirements_only";
  const profileName = sanitizeProfileName(input.profileName || `${input.clientType}-${input.name}`);
  return {
    projectId,
    name: input.name.trim().slice(0, 80),
    profileName,
    clientType: input.clientType,
    scope: effectiveScope,
    repository: effectiveScope === "requirements_and_code" ? repoDefaults.repository : "",
    branch: effectiveScope === "requirements_and_code" ? repoDefaults.branch : "",
    pairingCommand: `npm run mcp:pair -- --project "${projectId}" --client ${input.clientType} --name "${input.name.trim().replaceAll('"', "")}" --profile "${profileName}" --scope ${effectiveScope} --api "${env.BACKEND_URL.replace(/\/$/, "")}/api"`
  };
}

export async function listConnectionsForProject(projectId: string, userId: string) {
  await assertHumanProjectAccess(projectId, userId);
  const [connections, sessions, pendingPairings] = await Promise.all([
    McpConnection.find({ projectId }).select("-tokenHash").sort({ updatedAt: -1 }).lean(),
    McpAgentSession.find({ projectId }).sort({ lastActivityAt: -1 }).limit(100).lean(),
    McpPairingRequest.find({ projectId, status: "pending", expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).lean()
  ]);

  const now = Date.now();
  const latestSessionByConn = new Map<string, (typeof sessions)[number]>();
  for (const s of sessions) {
    const k = String(s.connectionId);
    if (!latestSessionByConn.has(k)) latestSessionByConn.set(k, s);
  }

  return {
    connections: connections.map((c) => {
      const s = latestSessionByConn.get(String(c._id));
      const isExpired = c.status === "active" && new Date(c.expiresAt).getTime() <= now;
      const effectiveStatus = c.status === "revoked" ? "revoked" : isExpired ? "expired" : "active";
      let displayState = effectiveStatus;
      if (effectiveStatus === "active") {
        if (s && s.status === "active" && now - new Date(s.lastActivityAt).getTime() <= SESSION_IDLE_MS) {
          displayState = c.lastSuccessfulToolAt ? "active" : "paired";
        } else if (c.lastSuccessfulToolAt) {
          displayState = "idle";
        } else {
          displayState = "paired";
        }
      }
      return {
        id: String(c._id),
        name: c.name,
        profileName: c.profileName,
        clientType: c.clientType,
        clientLabel: c.clientLabel,
        scope: c.scope,
        repository: c.repository || null,
        branch: c.branch || null,
        tokenPrefix: c.tokenPrefix,
        status: effectiveStatus,
        displayState,
        pairedAt: c.pairedAt,
        expiresAt: c.expiresAt,
        lastUsedAt: c.lastUsedAt,
        lastSuccessfulToolAt: c.lastSuccessfulToolAt,
        revokedAt: c.revokedAt,
        revokedReason: c.revokedReason
      };
    }),
    pendingPairings: pendingPairings.map((p) => ({
      pairingId: p.pairingId,
      userCode: p.userCode,
      name: p.name,
      profileName: p.profileName,
      clientType: p.clientType,
      scope: p.scope,
      repository: p.repository || null,
      branch: p.branch || null,
      expiresAt: p.expiresAt
    }))
  };
}

export async function revokeConnection(projectId: string, userId: string, connectionId: string, reason = "Revoked by user") {
  await assertHumanProjectAccess(projectId, userId);
  if (!mongoose.isValidObjectId(connectionId)) throw new HttpError(400, "Invalid connection ID");
  const now = new Date();
  const conn = await McpConnection.findOneAndUpdate(
    { _id: connectionId, projectId },
    { $set: { status: "revoked", revokedAt: now, revokedReason: reason.slice(0, 200) } },
    { returnDocument: "after" }
  ).select("-tokenHash").lean();
  if (!conn) throw new HttpError(404, "Connection not found");

  await Promise.all([
    McpAgentSession.updateMany({ connectionId: conn._id, status: { $in: ["active", "idle"] } }, { $set: { status: "revoked" } }),
    McpTaskRequest.updateMany(
      { connectionId: conn._id, status: { $in: ["preparing", "pending_review", "approved"] } },
      { $set: { status: "revoked", statusReason: "ACCESS_REVOKED" } }
    ),
    McpTaskSnapshot.updateMany(
      { connectionId: conn._id, status: { $in: ["draft", "approved"] } },
      { $set: { status: "revoked" } }
    )
  ]);

  emitProjectEvent(projectId, "mcp_updated", { kind: "connection_revoked", connectionId });
  logger.info("mcp_connection_revoked", { projectId, connectionId });
  return { id: String(conn._id), status: "revoked", revokedAt: now };
}

export async function authenticateMcpToken(rawToken: string): Promise<AuthenticatedMcp> {
  if (!rawToken.startsWith(MCP_TOKEN_PREFIX) || rawToken.length < 30 || rawToken.length > 160) {
    throw new HttpError(401, "Invalid MCP credential");
  }
  const tokenHash = sha256Hex(rawToken);
  const conn = await McpConnection.findOne({ tokenHash }).lean();
  if (!conn) throw new HttpError(401, "Invalid MCP credential");
  if (conn.status === "revoked") throw new HttpError(403, "ACCESS_REVOKED: This MCP connection has been revoked.");
  if (conn.status === "expired" || new Date(conn.expiresAt).getTime() <= Date.now()) {
    await McpConnection.updateOne({ _id: conn._id }, { $set: { status: "expired" } });
    throw new HttpError(401, "ACCESS_REVOKED: This MCP credential has expired.");
  }

  const [user, member, projectExists] = await Promise.all([
    User.findById(conn.userId).select("isActive").lean(),
    ProjectMember.findOne({ projectId: conn.projectId, userId: conn.userId }).lean(),
    Project.exists({ _id: conn.projectId })
  ]);
  if (!user || !user.isActive || !member || !projectExists) {
    throw new HttpError(403, "ACCESS_REVOKED: Account or project access is no longer valid.");
  }

  return {
    connectionId: String(conn._id),
    projectId: String(conn.projectId),
    userId: String(conn.userId),
    name: conn.name,
    profileName: conn.profileName,
    clientType: conn.clientType as McpClientType,
    clientLabel: conn.clientLabel || conn.clientType,
    scope: conn.scope as McpScope,
    repository: conn.repository || "",
    branch: conn.branch || "",
    expiresAt: new Date(conn.expiresAt)
  };
}

export const protectMcp: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    next(new HttpError(401, "MCP credential required"));
    return;
  }
  const token = header.slice("Bearer ".length).trim();
  // Explicitly reject JWTs (which contain dots) on MCP routes.
  if (!token.startsWith(MCP_TOKEN_PREFIX)) {
    next(new HttpError(401, "Scoped MCP connection credential required"));
    return;
  }
  authenticateMcpToken(token)
    .then((auth) => {
      req.mcpAuth = auth;
      next();
    })
    .catch((err) => next(err));
};

export async function upsertAgentSession(auth: AuthenticatedMcp, sessionId?: string, clientLabel?: string) {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  const safeId = sessionId && /^ses_[A-Za-z0-9_-]{12,64}$/.test(sessionId)
    ? sessionId
    : `ses_${randomBytes(12).toString("base64url")}`;
  const doc = await McpAgentSession.findOneAndUpdate(
    { sessionId: safeId, connectionId: auth.connectionId, projectId: auth.projectId },
    {
      $set: {
        clientLabel: (clientLabel || auth.clientLabel).slice(0, 120),
        status: "active",
        lastActivityAt: now,
        expiresAt
      },
      $setOnInsert: { startedAt: now }
    },
    { upsert: true, returnDocument: "after" }
  ).lean();
  await McpConnection.updateOne({ _id: auth.connectionId }, { $set: { lastUsedAt: now } });
  return doc;
}

export async function closeAgentSession(auth: AuthenticatedMcp, sessionId: string) {
  if (!sessionId) return;
  await McpAgentSession.updateOne(
    { sessionId, connectionId: auth.connectionId, projectId: auth.projectId },
    { $set: { status: "closed", lastActivityAt: new Date() } }
  );
}
