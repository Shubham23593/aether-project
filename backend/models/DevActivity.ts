import mongoose, { Schema } from "mongoose";

const workspaceSessionSchema = new Schema({
  projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  userName: { type: String, required: true },
  sessionKey: { type: String, required: true },
  repoFullName: { type: String, default: "" },
  branch: { type: String, default: "" },
  editorVersion: { type: String, default: "" },
  extensionVersion: { type: String, default: "0.1.0" },
  status: { type: String, enum: ["active", "disconnected"], default: "active" },
  startedAt: { type: Date, required: true },
  lastHeartbeatAt: { type: Date, required: true }
}, { timestamps: true });

workspaceSessionSchema.index({ projectId: 1, sessionKey: 1 }, { unique: true });

const relatedRequirementSchema = new Schema({
  requirementId: { type: String, required: true },
  requirementName: { type: String, required: true },
  description: { type: String, default: "" },
  matchSource: { type: String, enum: ["trace_accepted", "trace_pending", "keyword"], required: true },
  confidence: { type: Number, required: true },
  evidence: { type: [String], default: [] }
}, { _id: false });

const devActivitySchema = new Schema({
  projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
  eventId: { type: String, default: "" },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  userName: { type: String, required: true },
  sessionKey: { type: String, default: "" },
  eventType: { type: String, enum: ["created", "modified", "deleted", "renamed", "branch_changed"], required: true },
  filePath: { type: String, required: true },
  previousPath: { type: String, default: "" },
  repoFullName: { type: String, default: "" },
  branch: { type: String, default: "" },
  language: { type: String, default: "" },
  diffSummary: {
    addedLines: { type: Number, default: 0 },
    removedLines: { type: Number, default: 0 },
    hunks: { type: String, default: "" }
  },
  changedSymbols: { type: [String], default: [] },
  relatedRequirements: { type: [relatedRequirementSchema], default: [] },
  occurredAt: { type: Date, required: true }
}, { timestamps: true });

devActivitySchema.index({ projectId: 1, occurredAt: -1 });
devActivitySchema.index({ projectId: 1, eventType: 1, occurredAt: -1 });
devActivitySchema.index({ projectId: 1, eventId: 1 }, { unique: true, partialFilterExpression: { eventId: { $type: "string", $ne: "" } } });

const editorPairingSchema = new Schema({
  codeHash: { type: String, required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } }
});

export const WorkspaceSession = mongoose.model("WorkspaceSession", workspaceSessionSchema);
export const DevActivity = mongoose.model("DevActivity", devActivitySchema);
export const EditorPairingCode = mongoose.model("EditorPairingCode", editorPairingSchema);
