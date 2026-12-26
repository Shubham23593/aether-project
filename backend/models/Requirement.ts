import { Schema, model } from "mongoose";

const acceptanceCriterionSchema = new Schema({
  id: { type: String, required: true },
  text: { type: String, required: true },
  format: { type: String, enum: ["standard", "gwt"], default: "standard" },
  origin: { type: String, enum: ["document", "user", "ai_suggested"], default: "user" },
  approved: { type: Boolean, default: false },
  approvedAt: { type: Date, default: null }
}, { _id: false });

const requirementSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    documentId: { type: Schema.Types.ObjectId, ref: "Document", default: null, index: true },
    extractionId: { type: String, required: true, index: true },
    requirementId: { type: String, required: true },
    title: { type: String, default: "" },
    description: { type: String, required: true },
    origin: { type: String, enum: ["extracted", "manual"], default: "extracted", index: true },
    requirementType: { type: String, enum: ["Functional", "Non-Functional", "Business"], required: true },
    primaryCategory: { type: String, required: true },
    tags: { type: [String], default: [] },
    priority: { type: String, enum: ["Critical", "High", "Medium", "Low", "Unknown"], required: true },
    source: {
      documentId: { type: String, required: true },
      documentName: { type: String, required: true },
      page: { type: Number, default: null },
      section: { type: String, default: null }
    },
    sourceDocumentVersion: { type: Number, default: 1 },
    supportingText: { type: String, required: true },
    confidence: { type: Number, min: 0, max: 1, default: null },
    quality: { type: Schema.Types.Mixed, default: null },
    suggestions: { type: [String], default: [] },
    issues: { type: [Schema.Types.Mixed], default: [] },
    analysisStale: { type: Boolean, default: false },
    suggestedDependencies: { type: [String], default: [] },
    acceptanceCriteria: { type: [acceptanceCriterionSchema], default: [] },
    links: {
      type: [{
        targetId: { type: Schema.Types.ObjectId, required: true },
        type: { type: String, enum: ["depends_on", "related_to", "conflicts_with"], required: true },
        _id: false
      }],
      default: []
    },
    version: { type: Number, default: 1 },
    history: { type: [Schema.Types.Mixed], default: [] },
    reviewReason: { type: String, default: "" },
    approvedAt: { type: Date, default: null },
    mergedInto: { type: String, default: null },
    splitFromId: { type: String, default: null },
    changedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    status: { type: String, enum: ["pending_review", "accepted", "rejected"], default: "pending_review", index: true }
  },
  { timestamps: true }
);

requirementSchema.index({ projectId: 1, extractionId: 1, requirementId: 1 }, { unique: true });
requirementSchema.index({ projectId: 1, status: 1, updatedAt: -1 });
requirementSchema.index({ projectId: 1, primaryCategory: 1 });
requirementSchema.index({ projectId: 1, priority: 1 });

export const RequirementBaseline = model(
  "RequirementBaseline",
  new Schema(
    {
      projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
      name: { type: String, required: true, trim: true, maxlength: 120 },
      description: { type: String, default: "", maxlength: 500 },
      createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
      items: {
        type: [
          {
            requirementObjectId: { type: Schema.Types.ObjectId, required: true },
            requirementId: { type: String, required: true },
            version: { type: Number, required: true },
            description: { type: String, required: true },
            category: { type: String, required: true },
            priority: { type: String, required: true },
            acceptanceCriteriaCount: { type: Number, default: 0 },
            links: {
              type: [{ targetId: { type: Schema.Types.ObjectId, required: true }, type: { type: String, required: true }, _id: false }],
              default: []
            },
            _id: false
          }
        ],
        default: []
      }
    },
    { timestamps: true }
  ).index({ projectId: 1, createdAt: -1 })
);

export default model("Requirement", requirementSchema);
