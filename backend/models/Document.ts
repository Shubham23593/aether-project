import mongoose, { Schema } from "mongoose";

const previousVersionSchema = new Schema({
  version: { type: Number, required: true },
  originalName: { type: String, required: true },
  storageName: { type: String, required: true },
  fileSize: { type: Number, required: true },
  contentHash: { type: String, default: "" },
  charactersExtracted: { type: Number, default: 0 },
  replacedAt: { type: Date, required: true },
  replacedBy: { type: Schema.Types.ObjectId, ref: "User", required: true }
}, { _id: false });

const documentSchema = new Schema(
  {
    projectId: { type: Schema.Types.ObjectId, ref: "Project", required: true, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    originalName: { type: String, required: true },
    storageName: { type: String, required: true, unique: true },
    fileType: { type: String, enum: ["pdf", "docx", "txt", "md"], required: true },
    mimeType: { type: String, required: true },
    fileSize: { type: Number, required: true },
    contentHash: { type: String, default: "" },
    version: { type: Number, default: 1 },
    previousVersions: { type: [previousVersionSchema], default: [] },
    extractedText: { type: String, default: "" },
    pageCount: { type: Number, default: null },
    isScannedPdf: { type: Boolean, default: false },
    activeChunkGeneration: { type: String, default: null },
    lastIndexedHash: { type: String, default: "" },
    processingStage: { type: String, default: "Uploaded" },
    processingStatus: {
      type: String,
      enum: ["uploaded", "queued", "processing", "completed", "partial", "failed", "cancelled"],
      default: "uploaded"
    },
    processingError: { type: String, default: "" },
    lastJobId: { type: String, default: null },
    sourceMetadata: {
      extension: { type: String, required: true },
      charactersExtracted: { type: Number, default: 0 },
      extractedAt: { type: Date, required: true }
    }
  },
  { timestamps: true }
);

documentSchema.index({ projectId: 1, contentHash: 1 });
documentSchema.index({ projectId: 1, createdAt: -1 });

const DocumentModel = mongoose.model("Document", documentSchema);
export default DocumentModel;
