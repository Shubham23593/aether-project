import mongoose, { Schema } from "mongoose";

const backgroundJobSchema = new Schema({
  jobId: { type: String, required: true, unique: true },
  projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  type: {
    type: String,
    enum: ["document_index", "requirement_extract", "codebase_analysis", "graph_sync"],
    required: true
  },
  status: {
    type: String,
    enum: ["queued", "running", "completed", "partial", "failed", "cancelled"],
    default: "queued",
    index: true
  },
  stage: { type: String, default: "Queued" },
  progress: { type: Number, min: 0, max: 100, default: 0 },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 3 },
  dedupeKey: { type: String, default: "" },
  payload: { type: Schema.Types.Mixed, default: {} },
  result: { type: Schema.Types.Mixed, default: null },
  errorMessage: { type: String, default: "" },
  cancelRequested: { type: Boolean, default: false },
  nextRunAt: { type: Date, default: () => new Date() },
  leaseUntil: { type: Date, default: null },
  startedAt: { type: Date, default: null },
  finishedAt: { type: Date, default: null }
}, { timestamps: true });

backgroundJobSchema.index({ projectId: 1, createdAt: -1 });
backgroundJobSchema.index({ status: 1, nextRunAt: 1 });
backgroundJobSchema.index({ dedupeKey: 1, status: 1 });

const graphSyncOutboxSchema = new Schema({
  projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, unique: true },
  reason: { type: String, default: "manual" },
  status: {
    type: String,
    enum: ["pending", "processing", "synced", "failed"],
    default: "pending",
    index: true
  },
  pendingChangesCount: { type: Number, default: 0 },
  attempts: { type: Number, default: 0 },
  lastError: { type: String, default: "" },
  lastSyncedAt: { type: Date, default: null },
  lastRequestedAt: { type: Date, default: () => new Date() },
  lastNodeCount: { type: Number, default: 0 },
  lastEdgeCount: { type: Number, default: 0 }
}, { timestamps: true });

const webhookDeliverySchema = new Schema({
  deliveryId: { type: String, required: true, unique: true },
  event: { type: String, required: true },
  repositoryId: { type: Number, default: null },
  installationId: { type: Number, default: null },
  branch: { type: String, default: "" },
  commitSha: { type: String, default: "" },
  status: { type: String, enum: ["accepted", "ignored", "processed", "failed"], default: "accepted" },
  errorMessage: { type: String, default: "" },
  processedAt: { type: Date, default: null }
}, { timestamps: true });

const ragMessageSchema = new Schema({
  role: { type: String, enum: ["user", "assistant"], required: true },
  content: { type: String, required: true },
  sources: { type: [Schema.Types.Mixed], default: [] },
  createdAt: { type: Date, default: () => new Date() }
}, { _id: false });

const ragConversationSchema = new Schema({
  projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  title: { type: String, default: "Document Q&A" },
  documentIds: { type: [String], default: [] },
  messages: { type: [ragMessageSchema], default: [] }
}, { timestamps: true });

ragConversationSchema.index({ projectId: 1, userId: 1, updatedAt: -1 });

export const BackgroundJob = mongoose.model("BackgroundJob", backgroundJobSchema);
export const GraphSyncOutbox = mongoose.model("GraphSyncOutbox", graphSyncOutboxSchema);
export const WebhookDelivery = mongoose.model("WebhookDelivery", webhookDeliverySchema);
export const RagConversation = mongoose.model("RagConversation", ragConversationSchema);
