import mongoose, { Schema } from "mongoose";

export const MCP_CLIENT_TYPES = ["antigravity", "cursor", "claude_code", "other"] as const;
export type McpClientType = (typeof MCP_CLIENT_TYPES)[number];

export const MCP_SCOPES = ["requirements_only", "requirements_and_code"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const MCP_TASK_STATUSES = [
  "preparing",
  "pending_review",
  "approved",
  "rejected",
  "stale",
  "expired",
  "revoked",
  "failed",
  "cancelled"
] as const;
export type McpTaskStatus = (typeof MCP_TASK_STATUSES)[number];

const mcpConnectionSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    profileName: { type: String, required: true, trim: true, maxlength: 80 },
    clientType: { type: String, enum: MCP_CLIENT_TYPES, required: true },
    clientLabel: { type: String, default: "", maxlength: 120 },
    scope: { type: String, enum: MCP_SCOPES, default: "requirements_and_code" },
    repository: { type: String, default: "", maxlength: 200 },
    branch: { type: String, default: "", maxlength: 200 },
    tokenHash: { type: String, required: true, unique: true },
    tokenPrefix: { type: String, required: true, maxlength: 24 },
    status: { type: String, enum: ["active", "revoked", "expired"], default: "active", index: true },
    pairedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: true },
    lastUsedAt: { type: Date, default: null },
    lastSuccessfulToolAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: "", maxlength: 200 }
  },
  { timestamps: true }
);

mcpConnectionSchema.index({ projectId: 1, status: 1, updatedAt: -1 });
mcpConnectionSchema.index({ projectId: 1, profileName: 1 });

const mcpPairingRequestSchema = new Schema(
  {
    pairingId: { type: String, required: true, unique: true },
    userCode: { type: String, required: true, unique: true },
    challengeHash: { type: String, required: true },
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    approvedByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    connectionId: { type: Schema.Types.ObjectId, ref: "McpConnection", default: null },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    profileName: { type: String, required: true, trim: true, maxlength: 80 },
    clientType: { type: String, enum: MCP_CLIENT_TYPES, required: true },
    clientLabel: { type: String, default: "", maxlength: 120 },
    scope: { type: String, enum: MCP_SCOPES, default: "requirements_and_code" },
    repository: { type: String, default: "", maxlength: 200 },
    branch: { type: String, default: "", maxlength: 200 },
    status: {
      type: String,
      enum: ["pending", "approved", "consumed", "rejected", "expired"],
      default: "pending",
      index: true
    },
    expiresAt: { type: Date, required: true, index: { expires: 0 } }
  },
  { timestamps: true }
);

const mcpTaskRequestSchema = new Schema(
  {
    taskId: { type: String, required: true, unique: true },
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    connectionId: { type: Schema.Types.ObjectId, ref: "McpConnection", required: true, index: true },
    createdByUserId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    initiatedBy: { type: String, enum: ["agent", "web"], required: true },
    requestId: { type: String, default: "", maxlength: 120 },
    task: { type: String, required: true, trim: true, maxlength: 1000 },
    requirementHints: { type: [String], default: [] },
    scope: { type: String, enum: MCP_SCOPES, required: true },
    status: { type: String, enum: MCP_TASK_STATUSES, default: "pending_review", index: true },
    statusReason: { type: String, default: "", maxlength: 300 },
    reviewVersion: { type: Number, default: 1, min: 1 },
    activeSnapshotId: { type: String, default: null },
    excludedKeys: { type: [String], default: [] },
    warnings: { type: [String], default: [] },
    approvedByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: null },
    reviewExpiresAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, index: true },
    lastRetrievedAt: { type: Date, default: null },
    retrievalCount: { type: Number, default: 0 },
    associatedVsCodeSessionId: { type: String, default: null }
  },
  { timestamps: true }
);

mcpTaskRequestSchema.index({ projectId: 1, status: 1, updatedAt: -1 });
mcpTaskRequestSchema.index(
  { connectionId: 1, requestId: 1 },
  { unique: true, partialFilterExpression: { requestId: { $gt: "" } } }
);

const mcpTaskSnapshotSchema = new Schema(
  {
    snapshotId: { type: String, required: true, unique: true },
    taskRequestId: { type: Schema.Types.ObjectId, ref: "McpTaskRequest", required: true, index: true },
    taskId: { type: String, required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    connectionId: { type: Schema.Types.ObjectId, ref: "McpConnection", required: true, index: true },
    reviewVersion: { type: Number, required: true },
    status: {
      type: String,
      enum: ["draft", "approved", "superseded", "stale", "revoked", "expired"],
      default: "draft",
      index: true
    },
    task: { type: String, required: true },
    scope: { type: String, enum: MCP_SCOPES, required: true },
    projectSummary: { type: Schema.Types.Mixed, default: {} },
    baselineRef: { type: Schema.Types.Mixed, default: null },
    repository: { type: String, default: null },
    branch: { type: String, default: null },
    analyzedCommitSha: { type: String, default: null },
    remoteHeadSha: { type: String, default: null },
    graphStatus: { type: String, default: "unavailable" },
    requirements: { type: [Schema.Types.Mixed], default: [] },
    architectureRules: { type: [Schema.Types.Mixed], default: [] },
    documentEvidence: { type: [Schema.Types.Mixed], default: [] },
    codeFiles: { type: [Schema.Types.Mixed], default: [] },
    codeSymbols: { type: [Schema.Types.Mixed], default: [] },
    codeDependencies: { type: [Schema.Types.Mixed], default: [] },
    traceLinks: { type: [Schema.Types.Mixed], default: [] },
    warnings: { type: [String], default: [] },
    omissions: { type: [String], default: [] },
    sourceFingerprints: { type: Schema.Types.Mixed, default: {} },
    approvedByUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    approvedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: true }
  },
  { timestamps: true }
);

mcpTaskSnapshotSchema.index({ taskId: 1, reviewVersion: -1 });

const mcpAgentSessionSchema = new Schema(
  {
    sessionId: { type: String, required: true, unique: true },
    connectionId: { type: Schema.Types.ObjectId, ref: "McpConnection", required: true, index: true },
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    clientLabel: { type: String, default: "", maxlength: 120 },
    status: {
      type: String,
      enum: ["active", "idle", "closed", "revoked", "expired"],
      default: "active",
      index: true
    },
    startedAt: { type: Date, default: () => new Date() },
    lastActivityAt: { type: Date, default: () => new Date(), index: true },
    lastSuccessfulToolAt: { type: Date, default: null },
    lastToolName: { type: String, default: "" },
    expiresAt: { type: Date, required: true, index: true }
  },
  { timestamps: true }
);

const mcpToolAuditSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    connectionId: { type: Schema.Types.ObjectId, ref: "McpConnection", required: true, index: true },
    sessionId: { type: String, default: "" },
    taskId: { type: String, default: "" },
    snapshotId: { type: String, default: "" },
    toolName: { type: String, required: true },
    outcome: {
      type: String,
      enum: [
        "ok",
        "approval_required",
        "rejected",
        "stale",
        "expired",
        "revoked",
        "no_evidence",
        "invalid_input",
        "rate_limited",
        "not_found",
        "service_unavailable",
        "error"
      ],
      required: true
    },
    reasonCode: { type: String, default: "" },
    latencyMs: { type: Number, default: 0 },
    releasedCounts: {
      requirements: { type: Number, default: 0 },
      rules: { type: Number, default: 0 },
      excerpts: { type: Number, default: 0 },
      files: { type: Number, default: 0 },
      symbols: { type: Number, default: 0 },
      traces: { type: Number, default: 0 }
    },
    createdAt: { type: Date, default: () => new Date(), index: { expires: 90 * 24 * 60 * 60 } }
  },
  { timestamps: false }
);

mcpToolAuditSchema.index({ projectId: 1, createdAt: -1 });
mcpToolAuditSchema.index({ connectionId: 1, createdAt: -1 });

export const McpConnection = mongoose.model("McpConnection", mcpConnectionSchema);
export const McpPairingRequest = mongoose.model("McpPairingRequest", mcpPairingRequestSchema);
export const McpTaskRequest = mongoose.model("McpTaskRequest", mcpTaskRequestSchema);
export const McpTaskSnapshot = mongoose.model("McpTaskSnapshot", mcpTaskSnapshotSchema);
export const McpAgentSession = mongoose.model("McpAgentSession", mcpAgentSessionSchema);
export const McpToolAudit = mongoose.model("McpToolAudit", mcpToolAuditSchema);
