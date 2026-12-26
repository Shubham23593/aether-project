import type { Request, Response } from "express";
import { z } from "zod";
import { HttpError } from "../utils/http-error.js";
import { createManualRequirement, extractProjectRequirements, getProjectRequirement, listProjectRequirements } from "../services/requirement.service.js";
import {
  bulkUpdateRequirements,
  createRequirementBaseline,
  listRequirementBaselines,
  mergeRequirements,
  projectGraph,
  projectValidation,
  requirementHistory,
  restoreRequirementVersion,
  splitRequirement,
  suggestRequirementAcceptanceCriteria,
  syncProjectGraphImmediate,
  updateAcceptanceCriteria,
  updateReviewedRequirement
} from "../services/requirement-review.service.js";
import { getGraphSyncStatus } from "../services/neo4j-sync.service.js";
import { getProjectById } from "../services/project.service.js";
import { findProjectClarifications } from "../services/project-clarification.service.js";
import Requirement from "../models/Requirement.js";

const categoryEnum = z.enum([
  "Functional Requirements", "Non-Functional Requirements", "Security Requirements", "Performance Requirements",
  "Scalability Requirements", "Reliability and Availability Requirements", "Usability and Accessibility Requirements",
  "Compatibility Requirements", "Data and Privacy Requirements", "Compliance Requirements", "Integration Requirements",
  "Business Requirements"
]);

const extractSchema = z.object({ documentIds: z.array(z.string()).min(1).max(10) });

function param(req: Request, key: string) {
  const value = req.params[key];
  if (typeof value !== "string") throw new HttpError(400, `Invalid ${key}`);
  return value;
}

async function authorizedProject(req: Request) {
  if (!req.userId) throw new HttpError(401, "Sign in to continue");
  const projectId = param(req, "projectId");
  await getProjectById(projectId, req.userId);
  return projectId;
}

export async function extract(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const parsed = extractSchema.safeParse(req.body);
  if (!parsed.success) throw new HttpError(400, "Provide between 1 and 10 document IDs");
  const result = await extractProjectRequirements(projectId, req.userId!, parsed.data.documentIds);
  res.status(201).json({ success: true, data: result });
}

export async function list(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  if (status && !["pending_review", "accepted", "rejected", "conflicts", "needs_review"].includes(status)) {
    throw new HttpError(400, "Invalid requirement status");
  }
  const documentId = typeof req.query.documentId === "string" ? req.query.documentId : undefined;
  const paginated = req.query.paginated === "true";

  if (!paginated) {
    const requirements = await listProjectRequirements(projectId, {
      ...(status && ["pending_review", "accepted", "rejected"].includes(status) ? { status } : {}),
      ...(documentId ? { documentId } : {})
    });
    res.json({ success: true, data: requirements });
    return;
  }

  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(200, Math.max(5, Number(req.query.limit) || 25));
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const category = typeof req.query.category === "string" ? req.query.category.trim() : "";
  const priority = typeof req.query.priority === "string" ? req.query.priority.trim() : "";
  const sortField = req.query.sortBy === "requirementId" ? "requirementId"
    : req.query.sortBy === "priority" ? "priority"
      : req.query.sortBy === "status" ? "status"
        : "updatedAt";
  const sortDir = req.query.sortDir === "asc" ? 1 : -1;

  const filter: Record<string, unknown> = { projectId };
  if (status === "conflicts") filter["links.type"] = "conflicts_with";
  else if (status === "needs_review") filter.$or = [{ analysisStale: true }, { "issues.0": { $exists: true } }];
  else if (status) filter.status = status;

  if (documentId) filter.documentId = documentId;
  if (category) filter.primaryCategory = category;
  if (priority) filter.priority = priority;
  if (search) {
    const rx = new RegExp(search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const clause = [{ requirementId: rx }, { title: rx }, { description: rx }, { primaryCategory: rx }, { tags: rx }];
    if (filter.$or) {
      filter.$and = [{ $or: filter.$or as unknown[] }, { $or: clause }];
      delete filter.$or;
    } else {
      filter.$or = clause;
    }
  }

  const [items, total, allForCounts] = await Promise.all([
    Requirement.find(filter)
      .select("-history")
      .sort({ [sortField]: sortDir })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Requirement.countDocuments(filter),
    Requirement.find({ projectId }).select("status links analysisStale issues").lean()
  ]);

  const counts = { all: allForCounts.length, pending_review: 0, accepted: 0, rejected: 0, conflicts: 0, needs_review: 0 };
  for (const r of allForCounts) {
    if (r.status === "pending_review") counts.pending_review++;
    else if (r.status === "accepted") counts.accepted++;
    else if (r.status === "rejected") counts.rejected++;
    if ((r.links || []).some((l) => l.type === "conflicts_with")) counts.conflicts++;
    if (r.analysisStale || (r.issues || []).length > 0) counts.needs_review++;
  }

  res.json({
    success: true,
    data: {
      items,
      pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
      counts
    }
  });
}

export async function exportRequirements(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const format = req.query.format === "csv" ? "csv" : "json";
  const items = await Requirement.find({ projectId }).select("-history").sort({ requirementId: 1 }).lean();

  if (format === "json") {
    res.setHeader("Content-Disposition", 'attachment; filename="aether-requirements.json"');
    res.json({ success: true, data: items });
    return;
  }

  const esc = (val: unknown) => `"${String(val ?? "").replaceAll('"', '""')}"`;
  const header = ["Requirement ID", "Status", "Type", "Category", "Priority", "Description", "Source", "Version", "Updated At"].join(",");
  const rows = items.map((r) => [
    r.requirementId, r.status, r.requirementType, r.primaryCategory, r.priority,
    r.description, r.source?.documentName || "", r.version || 1,
    r.updatedAt ? new Date(r.updatedAt).toISOString() : ""
  ].map(esc).join(","));

  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="aether-requirements.csv"');
  res.send([header, ...rows].join("\n"));
}

export async function getOne(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  res.json({ success: true, data: await getProjectRequirement(projectId, param(req, "requirementId")) });
}

export async function review(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({
    title: z.string().trim().max(200).optional(),
    description: z.string().trim().min(1).max(2000).optional(),
    requirementType: z.enum(["Functional", "Non-Functional", "Business"]).optional(),
    primaryCategory: categoryEnum.optional(),
    priority: z.enum(["Critical", "High", "Medium", "Low", "Unknown"]).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
    links: z.array(z.object({
      targetId: z.string().regex(/^[a-f\d]{24}$/i),
      type: z.enum(["depends_on", "related_to", "conflicts_with"])
    }).strict()).max(100).optional(),
    status: z.enum(["pending_review", "accepted", "rejected"]).optional(),
    reviewReason: z.string().trim().max(300).optional(),
    expectedVersion: z.number().int().min(1).optional()
  }).strict().refine((changes) => Object.keys(changes).some((k) => k !== "expectedVersion"), "Change a requirement field or review status").safeParse(req.body);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "Invalid requirement update");
  const requirement = await updateReviewedRequirement(projectId, param(req, "requirementId"), req.userId!, body.data);
  res.json({ success: true, data: requirement });
}

export async function bulk(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({
    ids: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(100),
    action: z.enum(["approve", "reject", "pending_review", "categorize"]),
    primaryCategory: categoryEnum.optional(),
    priority: z.enum(["Critical", "High", "Medium", "Low", "Unknown"]).optional()
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "Invalid bulk action");
  res.json({ success: true, data: await bulkUpdateRequirements(projectId, req.userId!, body.data) });
}

export async function merge(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({
    primaryId: z.string().regex(/^[a-f\d]{24}$/i),
    duplicateId: z.string().regex(/^[a-f\d]{24}$/i)
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Provide valid primaryId and duplicateId");
  res.json({ success: true, data: await mergeRequirements(projectId, req.userId!, body.data.primaryId, body.data.duplicateId) });
}

export async function split(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({ parts: z.array(z.string().trim().min(1).max(2000)).min(2).max(5) }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Provide between 2 and 5 split requirement statements");
  res.status(201).json({ success: true, data: await splitRequirement(projectId, param(req, "requirementId"), req.userId!, body.data.parts) });
}

export async function restore(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({ version: z.number().int().min(1) }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Provide a valid version number");
  res.json({ success: true, data: await restoreRequirementVersion(projectId, param(req, "requirementId"), req.userId!, body.data.version) });
}

export async function saveAcceptanceCriteria(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({
    criteria: z.array(z.object({
      id: z.string().max(40).optional(),
      text: z.string().trim().min(1).max(500),
      format: z.enum(["standard", "gwt"]).optional(),
      origin: z.enum(["document", "user", "ai_suggested"]).optional(),
      approved: z.boolean().optional()
    })).max(20)
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, "Invalid acceptance criteria");
  res.json({ success: true, data: await updateAcceptanceCriteria(projectId, param(req, "requirementId"), req.userId!, body.data.criteria) });
}

export async function suggestCriteria(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  res.json({
    success: true,
    data: await suggestRequirementAcceptanceCriteria(projectId, param(req, "requirementId"), req.userId!)
  });
}

export async function createBaseline(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({
    name: z.string().trim().min(1, "Baseline name is required").max(120),
    description: z.string().trim().max(500).optional()
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "Invalid baseline details");
  res.status(201).json({
    success: true,
    data: await createRequirementBaseline(projectId, req.userId!, body.data)
  });
}

export async function listBaselines(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  res.json({ success: true, data: await listRequirementBaselines(projectId) });
}

export async function createManual(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const body = z.object({
    description: z.string().trim().min(1).max(2000),
    requirementType: z.enum(["Functional", "Non-Functional", "Business"]).default("Functional"),
    primaryCategory: categoryEnum.default("Functional Requirements"),
    priority: z.enum(["Critical", "High", "Medium", "Low", "Unknown"]).default("Unknown"),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).default([])
  }).safeParse(req.body);
  if (!body.success) throw new HttpError(400, body.error.issues[0]?.message ?? "Invalid requirement details");
  const requirement = await createManualRequirement(projectId, req.userId!, body.data);
  res.status(201).json({ success: true, data: requirement });
}

export async function clarify(req: Request, res: Response) {
  res.json({ success: true, data: await findProjectClarifications(await authorizedProject(req)) });
}

export async function validation(req: Request, res: Response) {
  res.json({ success: true, data: await projectValidation(await authorizedProject(req)) });
}

export async function graph(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const [data, syncStatus] = await Promise.all([projectGraph(projectId), getGraphSyncStatus(projectId)]);
  res.json({ success: true, data: { ...data, syncStatus } });
}

export async function graphStatus(req: Request, res: Response) {
  res.json({ success: true, data: await getGraphSyncStatus(await authorizedProject(req)) });
}

export async function syncGraph(req: Request, res: Response) {
  const projectId = await authorizedProject(req);
  const result = await syncProjectGraphImmediate(projectId);
  const syncStatus = await getGraphSyncStatus(projectId);
  res.json({ success: true, data: { ...result, syncStatus } });
}

export async function history(req: Request, res: Response) {
  res.json({ success: true, data: await requirementHistory(await authorizedProject(req), param(req, "requirementId")) });
}
