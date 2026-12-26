
import mongoose, { Schema, Document } from "mongoose";

export interface IDocumentChunk extends Document {
  projectId: mongoose.Types.ObjectId;
  documentId: mongoose.Types.ObjectId;
  chunkIndex: number;
  generation: string;
  text: string;
  section?: string | null;
  pageNumber?: number | null;
  paragraphIndex?: number | null;
  embedding: number[];
}

const documentChunkSchema = new Schema<IDocumentChunk>(
  {
    projectId: {
      type: Schema.Types.ObjectId,
      ref: "Project",
      required: true
    },

    documentId: {
      type: Schema.Types.ObjectId,
      ref: "Document",
      required: true
    },

    chunkIndex: {
      type: Number,
      required: true
    },

    generation: {
      type: String,
      required: true
    },

    text: {
      type: String,
      required: true
    },

    section: {
      type: String,
      default: null
    },

    pageNumber: {
      type: Number,
      default: null
    },

    paragraphIndex: {
      type: Number,
      default: null
    },

    embedding: {
      type: [Number],
      required: true
    }
  },
  {
    timestamps: true
  }
);

// Each saved generation has one record per chunk index.
documentChunkSchema.index(
  { documentId: 1, generation: 1, chunkIndex: 1 },
  { unique: true }
);

// Project-wise and document-wise filtering
documentChunkSchema.index({
  projectId: 1,
  documentId: 1
});

const DocumentChunk = mongoose.model<IDocumentChunk>(
  "DocumentChunk",
  documentChunkSchema
);

export default DocumentChunk;
