import mongoose from "mongoose";
import Requirement, { RequirementBaseline } from "../models/Requirement.js";
import Project from "../models/Project.js";
import { GitHubConnection } from "../models/GitHub.js";
import neo4jDriver from "../config/neo4j.js";
import { HttpError } from "../utils/http-error.js";
import { approvedGraph, createsDependencyCycle, suggestLinks, validateRequirements, type RequirementLink } from "./requirement-validation.js";
import { enqueueGraphSync, getGraphSyncStatus, reconcileOrphanTraceEdges } from "./neo4j-sync.service.js";
import { requestAcceptanceCriteria } from "./ai-service.client.js";
import { randomUUID } from "node:crypto";

function checkId(id: string) {
  if (!mongoose.isValidObjectId(id)) throw new HttpError(400, "Invalid requirement ID");
}

function snapshot(item: Record<string, any>) {
  return {
    version: item.version || 1,
    description: item.description,
    requirementType: item.requirementType,
    primaryCategory: item.primaryCategory,
    priority: item.priority,
    tags: item.tags || [],
    status: item.status,
    links: item.links || [],
    quality: item.quality || null,
    issues: item.issues || [],
    suggestions: item.suggestions || [],
    analysisStale: item.analysisStale || false,
    changedBy: item.changedBy || null,
    changedAt: item.updatedAt || item.createdAt
  };
}

async function markTracesStaleForRequirement(projectId: string, requirementId: string) {
  await GitHubConnection.updateOne(
    { projectId, "analysis.traces.requirementId": requirementId },
    { $set: { "analysis.traces.$[elem].stale": true } },
    { arrayFilters: [{ "elem.requirementId": requirementId }] }
  ).catch(() => undefined);
}

export async function updateReviewedRequirement(
  projectId: string, id: string, userId: string,
  changes: Record<string, unknown> & { links?: RequirementLink[] | undefined; expectedVersion?: number | undefined }
) {
  checkId(id);
  const { expectedVersion, ...fields } = changes;
  const current = await Requirement.findOne({ _id: id, projectId }).lean();
  if (!current) throw new HttpError(404, "Requirement not found");
  const version = current.version || 1;
  if (expectedVersion !== undefined && expectedVersion !== version) {
    throw new HttpError(409, "This requirement was updated in another tab. Reload to see the latest version.");
  }
  const contentChanged = Object.keys(fields).some((key) => !["status", "reviewReason"].includes(key));
  if (contentChanged && fields.status === "accepted") {
    throw new HttpError(400, "Save changes before approving the requirement");
  }
  if (fields.status === "accepted") {
    const dependencies = (current.links || []).filter((link) => link.type === "depends_on");
    const approved = await Requirement.countDocuments({
      projectId, _id: { $in: dependencies.map((link) => link.targetId) }, status: "accepted"
    });
    if (approved !== dependencies.length) throw new HttpError(400, "Approve dependencies first");
  }
  if (current.status === "accepted" && (contentChanged || (fields.status && fields.status !== "accepted"))) {
    const dependent = await Requirement.exists({ projectId, status: "accepted", links: { $elemMatch: { targetId: id, type: "depends_on" } } });
    if (dependent) throw new HttpError(409, "Move approved dependents to pending review before changing this requirement");
  }
  if (fields.links) {
    const items = await Requirement.find({ projectId }).select("description status links").lean();
    const byId = new Map(items.map((item) => [String(item._id), item]));
    const seen = new Set<string>();
    for (const link of fields.links) {
      const key = `${link.type}:${link.targetId}`;
      if (link.targetId === id || seen.has(key) || !byId.has(link.targetId) || byId.get(link.targetId)?.status === "rejected") {
        throw new HttpError(400, "Links must point to distinct, non-rejected requirements in this project");
      }
      seen.add(key);
    }
    const targets = fields.links.filter((link) => link.type === "depends_on").map((link) => link.targetId);
    if (createsDependencyCycle(items, id, targets)) throw new HttpError(400, "Dependency would create a cycle");
  }
  const versionFilter = current.version ? { version: current.version } : { version: { $exists: false } };
  const nextStatus = contentChanged ? "pending_review" : (fields.status as string | undefined) || current.status;
  const updated = await Requirement.findOneAndUpdate(
    { _id: id, projectId, ...versionFilter },
    {
      $set: {
        ...fields,
        status: nextStatus,
        ...(nextStatus === "accepted" ? { approvedAt: new Date() } : {}),
        ...(fields.description && fields.description !== current.description ? { analysisStale: true } : {}),
        version: version + 1, changedBy: userId
      },
      $push: { history: snapshot(current) }
    },
    { returnDocument: "after", runValidators: true }
  ).lean();
  if (!updated) throw new HttpError(409, "Requirement changed. Reload and try again.");

  if (current.status === "accepted" || nextStatus === "accepted") {
    if (contentChanged || nextStatus !== "accepted") {
      await markTracesStaleForRequirement(projectId, id);
    }
    await enqueueGraphSync(projectId, "requirement_updated");
  }
  return updated;
}

export async function bulkUpdateRequirements(
  projectId: string,
  userId: string,
  input: {
    ids: string[];
    action: "approve" | "reject" | "pending_review" | "categorize";
    primaryCategory?: string | undefined;
    priority?: string | undefined;
  }
) {
  const succeeded: string[] = [];
  const skipped: Array<{ id: string; reason: string }> = [];

  for (const id of [...new Set(input.ids)].slice(0, 100)) {
    try {
      if (input.action === "categorize") {
        const update: Record<string, unknown> = {};
        if (input.primaryCategory) update.primaryCategory = input.primaryCategory;
        if (input.priority) update.priority = input.priority;
        await updateReviewedRequirement(projectId, id, userId, update);
      } else {
        const status = input.action === "approve" ? "accepted" : input.action === "reject" ? "rejected" : "pending_review";
        if (status === "accepted") {
          const item = await Requirement.findOne({ _id: id, projectId }).select("links").lean();
          const hasConflict = (item?.links || []).some((l) => l.type === "conflicts_with");
          if (hasConflict) {
            skipped.push({ id, reason: "Has unresolved conflict link" });
            continue;
          }
        }
        await updateReviewedRequirement(projectId, id, userId, { status });
      }
      succeeded.push(id);
    } catch (error) {
      skipped.push({ id, reason: error instanceof HttpError ? error.message : "Could not update" });
    }
  }
  return { succeeded, skipped };
}

export async function restoreRequirementVersion(projectId: string, id: string, userId: string, targetVersion: number) {
  checkId(id);
  const current = await Requirement.findOne({ _id: id, projectId }).lean();
  if (!current) throw new HttpError(404, "Requirement not found");
  const entry = (current.history || []).find((h: { version?: number }) => h?.version === targetVersion) as Record<string, any> | undefined;
  if (!entry) throw new HttpError(404, `Version ${targetVersion} not found`);
  return updateReviewedRequirement(projectId, id, userId, {
    description: entry.description,
    requirementType: entry.requirementType,
    primaryCategory: entry.primaryCategory,
    priority: entry.priority,
    tags: entry.tags || [],
    reviewReason: `Restored from v${targetVersion}`
  });
}

export async function mergeRequirements(projectId: string, userId: string, primaryId: string, duplicateId: string) {
  checkId(primaryId);
  checkId(duplicateId);
  if (primaryId === duplicateId) throw new HttpError(400, "Choose two different requirements to merge");
  const [primary, duplicate] = await Promise.all([
    Requirement.findOne({ _id: primaryId, projectId }).lean(),
    Requirement.findOne({ _id: duplicateId, projectId }).lean()
  ]);
  if (!primary || !duplicate) throw new HttpError(404, "One or both requirements were not found");
  const combinedTags = [...new Set([...(primary.tags || []), ...(duplicate.tags || [])])].slice(0, 10);
  const merged = await updateReviewedRequirement(projectId, primaryId, userId, {
    description: primary.description.includes(duplicate.description)
      ? primary.description
      : `${primary.description} (Merged with ${duplicate.requirementId}: ${duplicate.description})`.slice(0, 2000),
    tags: combinedTags,
    reviewReason: `Merged duplicate ${duplicate.requirementId}`
  });
  await Requirement.updateOne(
    { _id: duplicateId, projectId },
    { $set: { status: "rejected", mergedInto: primary.requirementId, reviewReason: `Merged into ${primary.requirementId}`, changedBy: userId } }
  );
  await enqueueGraphSync(projectId, "requirement_merged");
  return merged;
}

export async function splitRequirement(projectId: string, id: string, userId: string, parts: string[]) {
  checkId(id);
  const original = await Requirement.findOne({ _id: id, projectId }).lean();
  if (!original) throw new HttpError(404, "Requirement not found");
  const cleaned = parts.map((p) => p.trim()).filter(Boolean);
  if (cleaned.length < 2 || cleaned.length > 5) throw new HttpError(400, "Provide 2 to 5 split statements");
  const created: Array<{ requirementId: string; [k: string]: unknown }> = [];
  for (let i = 0; i < cleaned.length; i++) {
    const doc = await Requirement.create({
      projectId,
      documentId: original.documentId ?? null,
      extractionId: randomUUID(),
      requirementId: `${original.requirementId}-S${i + 1}`,
      description: cleaned[i]!.slice(0, 2000),
      origin: "manual",
      requirementType: original.requirementType,
      primaryCategory: original.primaryCategory,
      priority: original.priority,
      tags: original.tags || [],
      source: original.source ?? { documentId: "manual", documentName: "Manual entry", page: null, section: null },
      supportingText: original.supportingText,
      splitFromId: original.requirementId,
      status: "pending_review",
      changedBy: userId
    });
    created.push(doc.toObject() as unknown as { requirementId: string; [k: string]: unknown });
  }
  await Requirement.updateOne(
    { _id: id, projectId },
    { $set: { status: "rejected", reviewReason: `Split into ${created.map((c) => c.requirementId).join(", ")}`, changedBy: userId } }
  );
  await enqueueGraphSync(projectId, "requirement_split");
  return created;
}

export async function updateAcceptanceCriteria(
  projectId: string,
  id: string,
  userId: string,
  criteria: Array<{ id?: string | undefined; text: string; format?: "standard" | "gwt" | undefined; origin?: "document" | "user" | "ai_suggested" | undefined; approved?: boolean | undefined }>
) {
  checkId(id);
  const current = await Requirement.findOne({ _id: id, projectId });
  if (!current) throw new HttpError(404, "Requirement not found");
  const normalized = criteria.slice(0, 20).map((c) => ({
    id: c.id || randomUUID().slice(0, 8),
    text: c.text.trim().slice(0, 500),
    format: c.format || "standard",
    origin: c.origin || "user",
    approved: Boolean(c.approved),
    approvedAt: c.approved ? new Date() : null
  }));
  current.set("acceptanceCriteria", normalized);
  current.changedBy = new mongoose.Types.ObjectId(userId);
  await current.save();
  return current.toObject();
}

export async function suggestRequirementAcceptanceCriteria(projectId: string, id: string, userId: string) {
  checkId(id);
  const current = await Requirement.findOne({ _id: id, projectId });
  if (!current) throw new HttpError(404, "Requirement not found");
  const result = await requestAcceptanceCriteria({
    description: current.description,
    supportingText: current.supportingText || "",
    category: current.primaryCategory || ""
  });
  const existing = (current.acceptanceCriteria || []).map((c) => ({
    id: c.id,
    text: c.text,
    format: c.format,
    origin: c.origin,
    approved: c.approved,
    approvedAt: c.approvedAt ?? null
  }));
  const seenTexts = new Set(existing.map((c) => c.text.trim().toLowerCase()));
  const appended: Array<{ id: string; text: string; format: "standard" | "gwt"; origin: "ai_suggested"; approved: false; approvedAt: null }> = [];
  for (const item of result.criteria || []) {
    const clean = item.text.trim().slice(0, 500);
    if (!clean || seenTexts.has(clean.toLowerCase())) continue;
    seenTexts.add(clean.toLowerCase());
    appended.push({
      id: randomUUID().slice(0, 8),
      text: clean,
      format: item.format === "gwt" ? "gwt" : "standard",
      origin: "ai_suggested",
      approved: false,
      approvedAt: null
    });
  }
  const merged = [...existing, ...appended].slice(0, 20);
  current.set("acceptanceCriteria", merged);
  current.changedBy = new mongoose.Types.ObjectId(userId);
  await current.save();
  return {
    requirement: current.toObject(),
    addedCount: appended.length,
    usedFallback: Boolean(result.usedFallback)
  };
}

export async function createRequirementBaseline(
  projectId: string,
  userId: string,
  input: { name: string; description?: string | undefined }
) {
  const accepted = await Requirement.find({ projectId, status: "accepted" })
    .select("requirementId version description primaryCategory priority acceptanceCriteria links")
    .sort({ requirementId: 1 })
    .lean();
  if (!accepted.length) {
    throw new HttpError(400, "Approve at least one requirement before creating a baseline snapshot");
  }
  const baseline = await RequirementBaseline.create({
    projectId: new mongoose.Types.ObjectId(projectId),
    name: input.name.trim(),
    description: (input.description || "").trim(),
    createdBy: new mongoose.Types.ObjectId(userId),
    items: accepted.map((r) => ({
      requirementObjectId: r._id,
      requirementId: r.requirementId,
      version: r.version || 1,
      description: r.description,
      category: r.primaryCategory,
      priority: r.priority,
      acceptanceCriteriaCount: (r.acceptanceCriteria || []).filter((c) => c.approved).length,
      links: (r.links || []).map((l) => ({ targetId: l.targetId, type: l.type }))
    }))
  });
  return baseline.toObject();
}

export async function listRequirementBaselines(projectId: string) {
  return RequirementBaseline.find({ projectId })
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
}

export async function requirementHistory(projectId: string, id: string) {
  checkId(id);
  const item = await Requirement.findOne({ _id: id, projectId }).lean();
  if (!item) throw new HttpError(404, "Requirement not found");
  return [...(item.history || []), snapshot(item)].reverse();
}

export async function projectValidation(projectId: string) {
  const items = await Requirement.find({ projectId }).select("description status links primaryCategory requirementId extractionId issues analysisStale suggestedDependencies").lean();
  const active = items.filter((item) => item.status !== "rejected");
  const categories = new Set(active.map((item) => item.primaryCategory));
  const suggestedAreas = ["Functional Requirements", "Security Requirements", "Performance Requirements",
    "Data and Privacy Requirements", "Reliability and Availability Requirements"];
  const currentAnalysis = active.map((item) => ({
    ...item, issues: item.analysisStale ? [] : item.issues,
    suggestedDependencies: item.analysisStale ? [] : item.suggestedDependencies
  }));
  const suggestions = new Map(suggestLinks(currentAnalysis).map((item) => [item.id, item.suggestions]));
  return {
    requirements: validateRequirements(active).map((check) => {
      const item = active.find((record) => String(record._id) === check.id);
      const duplicateIds = new Set(check.duplicates);
      for (const issue of item?.analysisStale ? [] : item?.issues || []) {
        if (issue.issueType !== "Duplicate" || !Array.isArray(issue.relatedRequirementIds)) continue;
        for (const other of active) {
          if (other.extractionId === item?.extractionId && other.requirementId !== item?.requirementId &&
            issue.relatedRequirementIds.includes(other.requirementId)) duplicateIds.add(String(other._id));
        }
      }
      return { ...check, duplicates: [...duplicateIds], suggestedLinks: suggestions.get(check.id) || [] };
    }),
    areasToReview: suggestedAreas.filter((category) => !categories.has(category))
  };
}

export async function projectGraph(projectId: string) {
  const items = await Requirement.find({ projectId, status: "accepted" })
    .select("requirementId description requirementType primaryCategory priority status links version source").lean();
  const graph = approvedGraph(items);
  return {
    nodes: graph.nodes.map((item) => ({
      id: String(item._id), requirementId: item.requirementId, description: item.description,
      category: item.primaryCategory, priority: item.priority, version: item.version || 1
    })),
    edges: graph.edges
  };
}

// Neo4j is a disposable projection. MongoDB holds the reviewed records and history.
export async function syncProjectGraph(projectId: string) {
  const graph = await projectGraph(projectId);
  await Project.updateOne({ _id: projectId }, { $set: { graphProjectionRequested: true } });
  const result = await enqueueGraphSync(projectId, "manual_sync").then(() => getGraphSyncStatus(projectId));
  return result;
}

export async function syncProjectGraphImmediate(projectId: string) {
  const graph = await projectGraph(projectId);
  await Project.updateOne({ _id: projectId }, { $set: { graphProjectionRequested: true } });
  const session = neo4jDriver.session();
  try {
    await session.executeWrite(async (tx) => {
      const keepIds = graph.nodes.map((n) => n.id);
      await reconcileOrphanTraceEdges(tx, projectId, keepIds);
      await tx.run("MATCH (n:AetherRequirement {projectId: $projectId}) WHERE NOT n.id IN $keepIds DETACH DELETE n", { projectId, keepIds });
      if (graph.nodes.length) {
        await tx.run(
          "UNWIND $nodes AS node MERGE (n:AetherRequirement {projectId: $projectId, id: node.id}) SET n += node",
          { projectId, nodes: graph.nodes }
        );
      }
      await tx.run("MATCH (:AetherRequirement {projectId: $projectId})-[r:AETHER_LINK]->(:AetherRequirement {projectId: $projectId}) DELETE r", { projectId });
      if (graph.edges.length) {
        await tx.run(
          "UNWIND $edges AS edge MATCH (a:AetherRequirement {projectId: $projectId, id: edge.source}), (b:AetherRequirement {projectId: $projectId, id: edge.target}) MERGE (a)-[:AETHER_LINK {type: edge.type}]->(b)",
          { projectId, edges: graph.edges }
        );
      }
    });
    const { GraphSyncOutbox } = await import("../models/BackgroundJob.js");
    await GraphSyncOutbox.findOneAndUpdate(
      { projectId },
      { $set: { status: "synced", pendingChangesCount: 0, attempts: 0, lastError: "", lastSyncedAt: new Date(), lastNodeCount: graph.nodes.length, lastEdgeCount: graph.edges.length } },
      { upsert: true }
    );
    return { nodes: graph.nodes.length, edges: graph.edges.length };
  } catch {
    throw new HttpError(503, "Neo4j is unavailable. The approved graph remains available in Aether.");
  } finally {
    await session.close();
  }
}

export async function deleteProjectGraph(projectId: string) {
  const session = neo4jDriver.session();
  try {
    await session.executeWrite((tx) =>
      tx.run("MATCH (n:AetherRequirement {projectId: $projectId}) DETACH DELETE n", { projectId })
    );
  } catch {
    throw new HttpError(503, "Neo4j is unavailable. Retry project deletion when it is reachable.");
  } finally {
    await session.close();
  }
}
