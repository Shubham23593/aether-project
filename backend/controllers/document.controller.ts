import fs from "node:fs/promises";
import path from "node:path";
import mongoose from "mongoose";
import type { Request, Response } from "express";
import DocumentModel from "../models/Document.js";
import { extractDocumentTextDetailed } from "../services/document-parser.service.js";
import { getDocumentStorage } from "../services/document-storage.service.js";
import { HttpError } from "../utils/http-error.js";
import { indexProjectDocument } from "../services/documentChunk.service.js";
import { enqueueJob, formatJob } from "../services/job.service.js";
import DocumentChunkModel from "../models/DocumentChunk.js";
import RequirementModel from "../models/Requirement.js";
import RequirementExtractionModel from "../models/RequirementExtraction.js";

function param(req: Request, name: string) {
  const value = req.params[name];
  if (typeof value !== "string") throw new HttpError(400, `Invalid ${name}`);
  return value;
}

function mapParseError(error: unknown): string {
  const msg = error instanceof Error ? error.message : "";
  if (msg === "EMPTY_FILE" || msg === "EMPTY_TEXT") return "This document appears empty and has no readable text.";
  if (msg === "INVALID_PDF_SIGNATURE") return "The file is not a valid PDF document.";
  if (msg === "INVALID_DOCX_SIGNATURE") return "The file is not a valid DOCX document.";
  if (msg === "BINARY_TEXT_FILE") return "The text file contains invalid binary data.";
  if (msg === "PASSWORD_PROTECTED_PDF") return "This PDF is password-protected. Remove the password and upload again.";
  if (msg === "CORRUPTED_PDF") return "This PDF appears corrupted and could not be read.";
  return "The file could not be read. Check that it is a valid document.";
}

export async function uploadDocument(req: Request, res: Response) {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a document to upload");
  const storage = getDocumentStorage();
  if (!req.userId) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(401, "Sign in to continue");
  }

  const projectId = param(req, "projectId");
  const fileType = path.extname(file.originalname).slice(1).toLowerCase();
  if (!["pdf", "docx", "txt", "md"].includes(fileType)) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(400, "Upload a PDF, DOCX, TXT, or Markdown file");
  }

  let parsed;
  try {
    parsed = await extractDocumentTextDetailed(file.path, fileType);
  } catch (error) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(400, mapParseError(error));
  }

  const allowDuplicate = req.query.allowDuplicate === "true" || req.body?.allowDuplicate === "true";
  if (!allowDuplicate && parsed.contentHash) {
    const duplicate = await DocumentModel.findOne({ projectId, contentHash: parsed.contentHash })
      .select("_id originalName version createdAt").lean();
    if (duplicate) {
      await fs.unlink(file.path).catch(() => undefined);
      throw new HttpError(409, `Duplicate file detected: "${duplicate.originalName}" (v${duplicate.version || 1}) already exists in this project.`);
    }
  }

  try {
    const document = await DocumentModel.create({
      projectId: new mongoose.Types.ObjectId(projectId),
      uploadedBy: new mongoose.Types.ObjectId(req.userId),
      originalName: path.basename(file.originalname),
      storageName: file.filename,
      fileType: fileType as "pdf" | "docx" | "txt" | "md",
      mimeType: file.mimetype,
      fileSize: file.size,
      contentHash: parsed.contentHash,
      version: 1,
      extractedText: parsed.text,
      pageCount: parsed.pageCount,
      isScannedPdf: parsed.isScannedPdf,
      processingStage: parsed.isScannedPdf ? "Scanned PDF (no text layer)" : "Uploaded",
      processingStatus: parsed.isScannedPdf ? "failed" : "uploaded",
      processingError: parsed.isScannedPdf
        ? "This PDF appears scanned or image-based with little extractable text. Local OCR (Tesseract) is not configured; upload a text-searchable PDF or DOCX."
        : "",
      sourceMetadata: {
        extension: `.${fileType}`,
        charactersExtracted: parsed.text.length,
        extractedAt: new Date()
      }
    });

    const out = document.toObject();
    delete (out as { storageName?: string }).storageName;
    res.status(201).json({ success: true, data: out });
  } catch (error) {
    await storage.deleteFile(file.filename);
    if (error instanceof HttpError) throw error;
    throw new HttpError(503, "The document could not be saved. Check the database connection and retry.");
  }
}

function normalizeForCompare(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function computeAffectedRequirementIds(
  previousText: string,
  nextText: string,
  requirements: Array<{ _id: unknown; supportingText?: string; description?: string }>
): mongoose.Types.ObjectId[] {
  const prevNorm = normalizeForCompare(previousText);
  const nextNorm = normalizeForCompare(nextText);
  if (!requirements.length) return [];
  if (prevNorm === nextNorm) return [];

  const affected: mongoose.Types.ObjectId[] = [];
  const nextWords = new Set(nextNorm.split(" ").filter((w) => w.length >= 4));
  const drasticShrink = previousText.length > 200 && nextText.length < previousText.length * 0.4;

  for (const req of requirements) {
    const evidence = normalizeForCompare(req.supportingText || req.description || "");
    if (!evidence || drasticShrink) {
      affected.push(req._id as mongoose.Types.ObjectId);
      continue;
    }
    // Exact snippet still present in the updated document -> unaffected.
    if (evidence.length >= 16 && nextNorm.includes(evidence)) {
      continue;
    }
    // Check significant token overlap against the updated document text.
    const tokens = Array.from(new Set(evidence.split(" ").filter((w) => w.length >= 4)));
    if (!tokens.length) {
      affected.push(req._id as mongoose.Types.ObjectId);
      continue;
    }
    const matched = tokens.filter((t) => nextWords.has(t)).length;
    if (matched / tokens.length < 0.75) {
      affected.push(req._id as mongoose.Types.ObjectId);
    }
  }
  return affected;
}

export async function replaceDocument(req: Request, res: Response) {
  const file = req.file;
  if (!file) throw new HttpError(400, "Choose a replacement document");
  if (!req.userId) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(401, "Sign in to continue");
  }
  const projectId = param(req, "projectId");
  const documentId = param(req, "documentId");
  if (!mongoose.isValidObjectId(documentId)) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(400, "Invalid document ID");
  }
  const existing = await DocumentModel.findOne({ _id: documentId, projectId });
  if (!existing) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(404, "Document not found");
  }

  const fileType = path.extname(file.originalname).slice(1).toLowerCase();
  if (!["pdf", "docx", "txt", "md"].includes(fileType)) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(400, "Upload a PDF, DOCX, TXT, or Markdown file");
  }

  let parsed;
  try {
    parsed = await extractDocumentTextDetailed(file.path, fileType);
  } catch (error) {
    await fs.unlink(file.path).catch(() => undefined);
    throw new HttpError(400, mapParseError(error));
  }

  const previousText = existing.extractedText || "";
  const previousEntry = {
    version: existing.version || 1,
    originalName: existing.originalName,
    storageName: existing.storageName,
    fileSize: existing.fileSize,
    contentHash: existing.contentHash || "",
    charactersExtracted: existing.sourceMetadata?.charactersExtracted || 0,
    replacedAt: new Date(),
    replacedBy: new mongoose.Types.ObjectId(req.userId)
  };

  existing.previousVersions.push(previousEntry);
  existing.version = (existing.version || 1) + 1;
  existing.originalName = path.basename(file.originalname);
  existing.storageName = file.filename;
  existing.fileType = fileType as "pdf" | "docx" | "txt" | "md";
  existing.mimeType = file.mimetype;
  existing.fileSize = file.size;
  existing.contentHash = parsed.contentHash;
  existing.extractedText = parsed.text;
  existing.pageCount = parsed.pageCount;
  existing.isScannedPdf = parsed.isScannedPdf;
  existing.processingStage = parsed.isScannedPdf ? "Scanned PDF (no text layer)" : "Updated — re-indexing queued";
  existing.processingStatus = parsed.isScannedPdf ? "failed" : "queued";
  existing.processingError = parsed.isScannedPdf ? "No extractable text found in replacement PDF. OCR is not configured locally." : "";
  existing.sourceMetadata = {
    extension: `.${fileType}`,
    charactersExtracted: parsed.text.length,
    extractedAt: new Date()
  };
  await existing.save();

  // Compare supporting evidence against the updated document text so only impacted
  // requirements are flagged stale while preserving approved history.
  const linkedRequirements = await RequirementModel.find({ projectId, documentId: existing._id })
    .select("_id supportingText description")
    .lean();
  const affectedIds = computeAffectedRequirementIds(previousText, parsed.text, linkedRequirements);
  let flaggedCount = 0;
  if (affectedIds.length > 0) {
    const flagged = await RequirementModel.updateMany(
      { _id: { $in: affectedIds }, projectId },
      { $set: { analysisStale: true } }
    );
    flaggedCount = flagged.modifiedCount;
  }

  let job = null;
  if (!parsed.isScannedPdf) {
    job = await enqueueJob({
      projectId,
      userId: req.userId,
      type: "document_index",
      payload: { documentId: String(existing._id) },
      dedupeKey: `index:${existing._id}`
    });
  }

  const out = existing.toObject();
  delete (out as { storageName?: string }).storageName;
  res.json({
    success: true,
    data: {
      document: out,
      affectedRequirements: flaggedCount,
      unchangedRequirements: Math.max(0, linkedRequirements.length - affectedIds.length),
      job: job ? formatJob(job) : null
    }
  });
}

export async function listDocuments(req: Request, res: Response) {
  const projectId = param(req, "projectId");
  const search = typeof req.query.q === "string" ? req.query.q.trim() : "";
  const fileType = typeof req.query.fileType === "string" ? req.query.fileType.trim().toLowerCase() : "";
  const filter: Record<string, unknown> = { projectId };
  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.originalName = { $regex: escaped, $options: "i" };
  }
  if (["pdf", "docx", "txt", "md"].includes(fileType)) {
    filter.fileType = fileType;
  }
  const sortField = req.query.sort === "name" ? "originalName" : req.query.sort === "size" ? "fileSize" : "updatedAt";
  const sortDir = req.query.dir === "asc" ? 1 : -1;

  const documents = await DocumentModel.find(filter)
    .select("-extractedText -storageName -previousVersions.storageName")
    .sort({ [sortField]: sortDir })
    .lean();
  res.json({ success: true, data: documents });
}

export async function getDocument(req: Request, res: Response) {
  const documentId = param(req, "documentId");
  if (!mongoose.isValidObjectId(documentId)) throw new HttpError(400, "Invalid document ID");
  const document = await DocumentModel.findOne({ _id: documentId, projectId: param(req, "projectId") })
    .select("-storageName -previousVersions.storageName").lean();
  if (!document) throw new HttpError(404, "Document not found");
  res.json({ success: true, data: document });
}

export async function downloadDocument(req: Request, res: Response) {
  const documentId = param(req, "documentId");
  if (!mongoose.isValidObjectId(documentId)) throw new HttpError(400, "Invalid document ID");
  const document = await DocumentModel.findOne({ _id: documentId, projectId: param(req, "projectId") }).lean();
  if (!document) throw new HttpError(404, "Document not found");
  const filePath = getDocumentStorage().localPath(document.storageName);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.download(filePath, path.basename(document.originalName));
}

export async function documentImpact(req: Request, res: Response) {
  const documentId = param(req, "documentId");
  if (!mongoose.isValidObjectId(documentId)) throw new HttpError(400, "Invalid document ID");
  const projectId = param(req, "projectId");
  const document = await DocumentModel.findOne({ _id: documentId, projectId }).select("originalName").lean();
  if (!document) throw new HttpError(404, "Document not found");
  const [totalRequirements, approvedRequirements, chunksCount] = await Promise.all([
    RequirementModel.countDocuments({ projectId, documentId }),
    RequirementModel.countDocuments({ projectId, documentId, status: "accepted" }),
    DocumentChunkModel.countDocuments({ projectId, documentId })
  ]);
  res.json({
    success: true,
    data: { documentId, name: document.originalName, totalRequirements, approvedRequirements, chunksCount }
  });
}

export async function deleteDocument(req: Request, res: Response) {
  const documentId = param(req, "documentId");
  if (!mongoose.isValidObjectId(documentId)) throw new HttpError(400, "Invalid document ID");
  const document = await DocumentModel.findOne({ _id: documentId, projectId: param(req, "projectId") });
  if (!document) throw new HttpError(404, "Document not found");

  const preserveApproved = req.query.preserveApproved !== "false";
  const storage = getDocumentStorage();

  await DocumentChunkModel.deleteMany({ documentId: document._id });
  const affectedExtractions = await RequirementExtractionModel.find({ documentIds: document._id });

  const reqDeleteFilter = preserveApproved
    ? { documentId: document._id, status: { $ne: "accepted" as const } }
    : { documentId: document._id };
  const removedRequirements = await RequirementModel.find(reqDeleteFilter).select("extractionId requirementId").lean();
  const removedRequirementIds = new Set(removedRequirements.map((requirement) => requirement.requirementId));
  await RequirementModel.deleteMany(reqDeleteFilter);

  if (preserveApproved) {
    // Detach approved requirements safely so history and audit evidence remain preserved.
    await RequirementModel.updateMany(
      { documentId: document._id, status: "accepted" },
      { $set: { documentId: null, analysisStale: true } }
    );
  }

  for (const extraction of affectedExtractions) {
    const sourceNames = extraction.documentIds.map((id, index) => ({ id: String(id), name: extraction.documentNames[index] }));
    const remainingSources = sourceNames.filter((source) => source.id !== String(document._id));
    if (!remainingSources.length && (await RequirementModel.countDocuments({ extractionId: extraction.extractionId })) === 0) {
      await extraction.deleteOne();
      continue;
    }
    extraction.documentIds = remainingSources.map((source) => new mongoose.Types.ObjectId(source.id)) as typeof extraction.documentIds;
    extraction.documentNames = remainingSources.map((source) => source.name).filter((name): name is string => Boolean(name));
    extraction.otherStatements = extraction.otherStatements.filter(
      (statement) => statement?.source?.documentId !== String(document._id)
    );
    extraction.requirementCount = await RequirementModel.countDocuments({ extractionId: extraction.extractionId });
    await extraction.save();
  }

  if (removedRequirementIds.size > 0) {
    const survivingRequirements = await RequirementModel.find({
      extractionId: { $in: removedRequirements.map((requirement) => requirement.extractionId) }
    });
    for (const requirement of survivingRequirements) {
      requirement.issues = requirement.issues.filter(
        (issue) => !issue?.relatedRequirementIds?.some((id: string) => removedRequirementIds.has(id))
      );
      await requirement.save();
    }
  }

  await storage.deleteFile(document.storageName);
  for (const prev of document.previousVersions || []) {
    await storage.deleteFile(prev.storageName);
  }
  await document.deleteOne();
  res.json({ success: true, message: "Document deleted" });
}

export async function indexDocument(req: Request, res: Response) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  const result = await indexProjectDocument(param(req, "projectId"), param(req, "documentId"), req.userId);
  res.json({ success: true, data: result });
}

export async function queueDocumentProcessing(req: Request, res: Response) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  const projectId = param(req, "projectId");
  const documentId = param(req, "documentId");
  if (!mongoose.isValidObjectId(documentId)) throw new HttpError(400, "Invalid document ID");
  const doc = await DocumentModel.findOne({ _id: documentId, projectId });
  if (!doc) throw new HttpError(404, "Document not found");
  if (doc.isScannedPdf) {
    throw new HttpError(422, "This PDF has no extractable text (scanned PDF). Local OCR is not configured.");
  }
  const mode = req.body?.mode === "index" ? "document_index" : "requirement_extract";
  const job = await enqueueJob({
    projectId,
    userId: req.userId,
    type: mode,
    payload: mode === "document_index" ? { documentId } : { documentIds: [documentId] },
    dedupeKey: `${mode}:${documentId}`
  });
  await DocumentModel.updateOne({ _id: documentId }, { $set: { processingStage: "Queued", processingStatus: "queued", lastJobId: job.jobId } });
  res.status(202).json({ success: true, data: formatJob(job) });
}
