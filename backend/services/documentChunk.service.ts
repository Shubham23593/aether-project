import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import DocumentChunk from "../models/DocumentChunk.js";
import DocumentModel from "../models/Document.js";
import ProjectMember from "../models/ProjectMember.js";
import { HttpError } from "../utils/http-error.js";
import fs from "node:fs/promises";
import path from "node:path";
import { documentUploadDirectory } from "../middleware/upload.middleware.js";
import { requestDocumentChunking } from "./ai-service.client.js";

interface ChunkInput {
  chunkIndex: number;
  text: string;
  embedding: number[];
  section?: string | null | undefined;
  pageNumber?: number | null | undefined;
  paragraphIndex?: number | null | undefined;
}

/**
 * Migrate the old unique index and mark existing chunks as the active generation.
 * This runs once at backend startup, before requests are accepted.
 */
export async function prepareDocumentChunkStorage() {
  const indexes = await DocumentChunk.collection.indexes().catch((error: { code?: number }) => {
    if (error.code === 26) return [];
    throw error;
  });
  const oldUniqueIndex = indexes.find((index) =>
    index.unique === true &&
    Object.keys(index.key ?? {}).join(",") === "documentId,chunkIndex"
  );

  if (oldUniqueIndex?.name) {
    await DocumentChunk.collection.dropIndex(oldUniqueIndex.name);
  }

  const legacyDocumentIds = await DocumentChunk.distinct("documentId", {
    generation: { $exists: false }
  });

  for (const documentId of legacyDocumentIds) {
    const document = await DocumentModel.findById(documentId).select("activeChunkGeneration");
    if (!document) {
      await DocumentChunk.deleteMany({ documentId, generation: { $exists: false } });
      continue;
    }

    if (document.activeChunkGeneration) {
      // A newer generation is already active, so these are leftovers from an older run.
      await DocumentChunk.deleteMany({ documentId, generation: { $exists: false } });
      continue;
    }

    const legacyGeneration = `legacy-${String(documentId)}`;
    await DocumentChunk.updateMany(
      { documentId, generation: { $exists: false } },
      { $set: { generation: legacyGeneration } }
    );
    await DocumentModel.updateOne(
      { _id: documentId, activeChunkGeneration: null },
      { $set: { activeChunkGeneration: legacyGeneration } }
    );
  }

  await DocumentChunk.collection.createIndex(
    { documentId: 1, generation: 1, chunkIndex: 1 },
    { unique: true, name: "documentId_1_generation_1_chunkIndex_1" }
  );
}

export async function indexProjectDocument(
  projectId: string,
  documentId: string,
  userId: string,
  force = false
) {
  if (!mongoose.isValidObjectId(projectId) || !mongoose.isValidObjectId(documentId)) {
    throw new HttpError(400, "Invalid project or document ID");
  }
  const document = await DocumentModel.findOne({ _id: documentId, projectId });
  if (!document) throw new HttpError(404, "Document not found in this project");

  // Incremental indexing: reuse the active chunk generation when content SHA-256 is unchanged.
  if (
    !force &&
    document.activeChunkGeneration &&
    document.contentHash &&
    document.lastIndexedHash === document.contentHash
  ) {
    const existingCount = await DocumentChunk.countDocuments({
      documentId: document._id,
      generation: document.activeChunkGeneration
    });
    if (existingCount > 0) {
      return {
        documentId: String(document._id),
        totalChunks: existingCount,
        generation: document.activeChunkGeneration,
        oldChunksRemoved: true,
        reused: true,
        message: "Document content unchanged; reused existing chunk index",
        documentName: document.originalName,
        indexedAt: new Date()
      };
    }
  }

  if (!process.env.AI_INTERNAL_API_KEY) throw new HttpError(503, "AI service is not configured");

  const filePath = path.join(documentUploadDirectory, path.basename(document.storageName));
  const fileBytes = await fs.readFile(filePath).catch(() => {
    throw new HttpError(404, "Original document file is missing. Upload it again to index it.");
  });
  const form = new FormData();
  form.set("document_id", String(document._id));
  form.set("document_name", document.originalName);
  form.set("file", new Blob([fileBytes], { type: document.mimeType }), document.originalName);

  let result: { documentId?: string; chunks?: ChunkInput[] };
  try {
    result = await requestDocumentChunking(form) as { documentId?: string; chunks?: ChunkInput[] };
  } catch {
    throw new HttpError(502, "Could not prepare document embeddings. Check that the AI service is running.");
  }
  if (result.documentId !== String(document._id) || !Array.isArray(result.chunks) || !result.chunks.length) {
    throw new HttpError(422, "No searchable text could be indexed from this document");
  }

  const stored = await storeDocumentChunks(projectId, documentId, userId, result.chunks);
  if (document.contentHash) {
    await DocumentModel.updateOne(
      { _id: document._id, activeChunkGeneration: stored.generation },
      { $set: { lastIndexedHash: document.contentHash } }
    );
  }
  return { ...stored, reused: false, documentName: document.originalName, indexedAt: new Date() };
}

export const storeDocumentChunks = async (
  projectId: string,
  documentId: string,
  userId: string,
  chunks: ChunkInput[]
) => {
  if (
    !mongoose.isValidObjectId(projectId) ||
    !mongoose.isValidObjectId(documentId) ||
    !mongoose.isValidObjectId(userId)
  ) {
    throw new HttpError(400, "Invalid project, document or user ID");
  }

  const membership = await ProjectMember.findOne({ projectId, userId });
  if (!membership) throw new HttpError(404, "Project not found");

  const document = await DocumentModel.findOne({ _id: documentId, projectId });
  if (!document) throw new HttpError(404, "Document not found in this project");
  if (!chunks.length) throw new HttpError(400, "No chunks provided");

  const seenIndexes = new Set<number>();
  for (const chunk of chunks) {
    if (!Number.isInteger(chunk.chunkIndex) || chunk.chunkIndex < 0) {
      throw new HttpError(400, "Chunk indexes must be non-negative integers");
    }
    if (seenIndexes.has(chunk.chunkIndex)) {
      throw new HttpError(400, "Chunk indexes must be unique in one request");
    }
    seenIndexes.add(chunk.chunkIndex);

    if (!chunk.text.trim()) throw new HttpError(400, "Chunk text cannot be empty");
    if (!Array.isArray(chunk.embedding) || chunk.embedding.length !== 384) {
      throw new HttpError(400, "Embedding must contain 384 dimensions");
    }
    if (!chunk.embedding.every(Number.isFinite)) {
      throw new HttpError(400, "Embedding contains invalid numbers");
    }
  }

  const previousGeneration = document.activeChunkGeneration ?? null;
  const nextGeneration = randomUUID();
  const chunkDocuments = chunks.map((chunk) => ({
    projectId: new mongoose.Types.ObjectId(projectId),
    documentId: new mongoose.Types.ObjectId(documentId),
    generation: nextGeneration,
    chunkIndex: chunk.chunkIndex,
    text: chunk.text,
    section: typeof chunk.section === "string" && chunk.section.trim() ? chunk.section.trim().slice(0, 200) : null,
    pageNumber: typeof chunk.pageNumber === "number" && Number.isFinite(chunk.pageNumber) ? Math.floor(chunk.pageNumber) : null,
    paragraphIndex: typeof chunk.paragraphIndex === "number" && Number.isFinite(chunk.paragraphIndex) ? Math.floor(chunk.paragraphIndex) : null,
    embedding: chunk.embedding
  }));

  // Write a complete hidden generation first. Search still reads the old generation.
  try {
    await DocumentChunk.insertMany(chunkDocuments, { ordered: true });
  } catch (error) {
    await DocumentChunk.deleteMany({ documentId, generation: nextGeneration });
    throw error;
  }

  // This single-document update is the atomic point where the new generation becomes active.
  const swapResult = await DocumentModel.updateOne(
    { _id: documentId, projectId, activeChunkGeneration: previousGeneration },
    { $set: { activeChunkGeneration: nextGeneration } }
  );

  if (swapResult.modifiedCount !== 1) {
    await DocumentChunk.deleteMany({ documentId, generation: nextGeneration });
    throw new HttpError(409, "Another chunk replacement finished first. Retry this request.");
  }

  let oldChunksRemoved = true;
  if (previousGeneration) {
    try {
      // Delete only the generation this request replaced, never a newer concurrent generation.
      await DocumentChunk.deleteMany({ documentId, generation: previousGeneration });
    } catch (error) {
      oldChunksRemoved = false;
      console.error("Old chunk generation cleanup failed:", error);
    }
  }

  return {
    documentId,
    totalChunks: chunks.length,
    generation: nextGeneration,
    oldChunksRemoved,
    message: "Document chunks stored successfully"
  };
};

export type RankedChunk = {
  projectId: unknown;
  documentId: unknown;
  chunkIndex: number;
  text: string;
  section?: string | null;
  pageNumber?: number | null;
  paragraphIndex?: number | null;
  similarity: number;
  semanticScore?: number;
  lexicalScore?: number;
};

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "what", "when", "where", "which", "who", "how", "does", "must", "should",
  "shall", "will", "can", "could", "have", "has", "had", "into", "about",
  "your", "our", "not", "all", "any", "but", "they", "their", "them"
]);

function tokenizeForLexical(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token));
}

export function computeLexicalScore(queryText: string, chunkText: string, section?: string | null): number {
  const queryNorm = queryText.trim().toLowerCase();
  if (!queryNorm) return 0;
  const tokens = Array.from(new Set(tokenizeForLexical(queryNorm)));
  if (!tokens.length) return 0;
  const haystack = `${section ?? ""} ${chunkText}`.toLowerCase();
  let matched = 0;
  for (const token of tokens) {
    if (haystack.includes(token)) matched += 1;
  }
  let score = matched / tokens.length;
  // Boost exact multi-word phrase matches and heading matches.
  if (queryNorm.length >= 6 && haystack.includes(queryNorm)) {
    score = Math.min(1, score + 0.25);
  }
  if (section) {
    const sectionLower = section.toLowerCase();
    const sectionHits = tokens.filter((t) => sectionLower.includes(t)).length;
    if (sectionHits > 0) {
      score = Math.min(1, score + 0.1 * (sectionHits / tokens.length));
    }
  }
  return Math.max(0, Math.min(1, score));
}

export function hybridRerankChunks(
  candidates: RankedChunk[],
  queryText: string | undefined,
  topK: number
): RankedChunk[] {
  const hasLexical = Boolean(queryText && queryText.trim().length > 0);
  return candidates
    .map((chunk) => {
      const semantic = Math.max(0, Math.min(1, Number(chunk.similarity) || 0));
      const lexical = hasLexical
        ? computeLexicalScore(queryText!, chunk.text, chunk.section)
        : 0;
      const combined = hasLexical ? semantic * 0.75 + lexical * 0.25 : semantic;
      return {
        ...chunk,
        semanticScore: Math.round(semantic * 10000) / 10000,
        lexicalScore: Math.round(lexical * 10000) / 10000,
        similarity: Math.round(combined * 10000) / 10000
      };
    })
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!;
    const y = b[i]!;
    dot += x * y;
    normA += x * x;
    normB += y * y;
  }
  const denom = Math.sqrt(normA * normB);
  if (!denom || !Number.isFinite(denom)) return 0;
  // Atlas cosine vectorSearchScore maps [-1, 1] -> [0, 1] via (1 + cos) / 2.
  return Math.max(0, Math.min(1, (1 + dot / denom) / 2));
}

export function rankChunksByCosine<T extends {
  projectId: unknown;
  documentId: unknown;
  chunkIndex: number;
  text: string;
  section?: string | null;
  pageNumber?: number | null;
  paragraphIndex?: number | null;
  embedding: number[];
}>(chunks: T[], queryEmbedding: number[], topK: number): RankedChunk[] {
  return chunks
    .map((chunk) => ({
      projectId: chunk.projectId,
      documentId: chunk.documentId,
      chunkIndex: chunk.chunkIndex,
      text: chunk.text,
      section: chunk.section ?? null,
      pageNumber: chunk.pageNumber ?? null,
      paragraphIndex: chunk.paragraphIndex ?? null,
      similarity: Math.round(cosineSimilarity(chunk.embedding, queryEmbedding) * 10000) / 10000
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}

function isVectorSearchUnsupported(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? Number(error.code) : 0;
  const msg = "message" in error ? String(error.message) : "";
  return (
    code === 40324 ||
    code === 31082 ||
    code === 59 ||
    /\$vectorSearch|vectorSearch|Unrecognized pipeline stage|PlanExecutor|search index.*not found/i.test(msg)
  );
}

export const searchSimilarChunks = async (
  projectId: string,
  userId: string,
  queryEmbedding: number[],
  topK: number = 5,
  queryText?: string
) => {
  if (!mongoose.isValidObjectId(projectId) || !mongoose.isValidObjectId(userId)) {
    throw new HttpError(400, "Invalid project or user ID");
  }
  if (
    !Array.isArray(queryEmbedding) ||
    queryEmbedding.length !== 384 ||
    !queryEmbedding.every(Number.isFinite)
  ) {
    throw new HttpError(400, "Invalid query embedding");
  }
  if (!Number.isInteger(topK) || topK <= 0 || topK > 50) {
    throw new HttpError(400, "topK must be an integer between 1 and 50");
  }

  const membership = await ProjectMember.findOne({ projectId, userId });
  if (!membership) throw new HttpError(404, "Project not found");

  const projectObjectId = new mongoose.Types.ObjectId(projectId);
  const activeGenerations = await DocumentModel.distinct("activeChunkGeneration", {
    projectId: projectObjectId,
    activeChunkGeneration: { $type: "string" }
  });
  if (!activeGenerations.length) return [];

  const poolSize = Math.min(50, Math.max(topK * 3, topK));

  try {
    const results = await DocumentChunk.aggregate([
      {
        $vectorSearch: {
          index: "document_chunks_vector_index",
          path: "embedding",
          queryVector: queryEmbedding,
          numCandidates: Math.max(topK * 20, 100),
          limit: poolSize,
          filter: {
            $and: [
              { projectId: { $eq: projectObjectId } },
              { generation: { $in: activeGenerations } }
            ]
          }
        }
      },
      {
        $project: {
          projectId: 1,
          documentId: 1,
          chunkIndex: 1,
          text: 1,
          section: 1,
          pageNumber: 1,
          paragraphIndex: 1,
          similarity: { $meta: "vectorSearchScore" }
        }
      },
    ]);
    return hybridRerankChunks(results as RankedChunk[], queryText, topK);
  } catch (error) {
    if (!isVectorSearchUnsupported(error)) throw error;
    // Local MongoDB does not ship Atlas $vectorSearch; fall back to exact cosine ranking
    // over the project's active chunk generations (bounded to keep memory safe), then rerank.
    const candidates = await DocumentChunk.find({
      projectId: projectObjectId,
      generation: { $in: activeGenerations }
    })
      .select("projectId documentId chunkIndex text section pageNumber paragraphIndex embedding")
      .limit(2000)
      .lean();
    const semanticPool = rankChunksByCosine(candidates, queryEmbedding, poolSize);
    return hybridRerankChunks(semanticPool, queryText, topK);
  }
};
