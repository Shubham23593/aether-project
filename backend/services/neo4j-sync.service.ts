import mongoose from "mongoose";
import { GraphSyncOutbox } from "../models/BackgroundJob.js";
import Project from "../models/Project.js";
import Requirement from "../models/Requirement.js";
import neo4jDriver from "../config/neo4j.js";
import { approvedGraph } from "./requirement-validation.js";
import { emitProjectEvent } from "./job.service.js";
import { logger } from "../utils/logger.js";

const processingProjects = new Set<string>();

export async function getGraphSyncStatus(projectId: string) {
  const [outbox, project] = await Promise.all([
    GraphSyncOutbox.findOne({ projectId }).lean(),
    Project.findById(projectId).select("graphProjectionRequested updatedAt").lean()
  ]);
  if (!outbox) {
    return {
      status: project?.graphProjectionRequested ? "synced" : "never_synced",
      pendingChangesCount: 0,
      lastSyncedAt: null,
      lastRequestedAt: null,
      lastError: "",
      lastNodeCount: 0,
      lastEdgeCount: 0,
      reason: ""
    };
  }
  return {
    status: outbox.status,
    pendingChangesCount: outbox.pendingChangesCount || 0,
    lastSyncedAt: outbox.lastSyncedAt || null,
    lastRequestedAt: outbox.lastRequestedAt || null,
    lastError: outbox.lastError || "",
    lastNodeCount: outbox.lastNodeCount || 0,
    lastEdgeCount: outbox.lastEdgeCount || 0,
    reason: outbox.reason || ""
  };
}

export async function enqueueGraphSync(projectId: string, reason = "requirement_change") {
  if (!mongoose.isValidObjectId(projectId)) return;
  const now = new Date();
  const doc = await GraphSyncOutbox.findOneAndUpdate(
    { projectId },
    {
      $set: { status: "pending", reason, lastRequestedAt: now, lastError: "" },
      $inc: { pendingChangesCount: 1 }
    },
    { upsert: true, returnDocument: "after" }
  ).lean();
  if (doc) emitProjectEvent(projectId, "graph_sync_updated", { status: "pending", reason, pendingChangesCount: doc.pendingChangesCount });
  // Run asynchronous sync cleanly without blocking the HTTP response.
  setImmediate(() => { void processGraphSyncOutbox(projectId); });
}

export async function reconcileOrphanTraceEdges(
  tx: { run: (query: string, params?: Record<string, unknown>) => Promise<unknown> },
  projectId: string,
  keepRequirementIds: string[]
) {
  // Remove stale RELATED_TO edges where the requirement is no longer accepted or
  // either endpoint is missing from the active project projection.
  await tx.run(
    "MATCH (r:AetherRequirement {projectId: $projectId})-[rel:RELATED_TO]->(c:AetherCode {projectId: $projectId}) " +
    "WHERE rel.codeTraceProjectId = $projectId AND (NOT r.id IN $keepIds OR c.id IS NULL) DELETE rel",
    { projectId, keepIds: keepRequirementIds }
  );
  // Also prune any orphaned AETHER_LINK pointing to non-accepted requirement nodes.
  await tx.run(
    "MATCH (a:AetherRequirement {projectId: $projectId})-[rel:AETHER_LINK]->(b:AetherRequirement {projectId: $projectId}) " +
    "WHERE NOT a.id IN $keepIds OR NOT b.id IN $keepIds DELETE rel",
    { projectId, keepIds: keepRequirementIds }
  );
}

export async function reconcileProjectGraph(projectId: string) {
  const items = await Requirement.find({ projectId, status: "accepted" }).select("_id").lean();
  const keepIds = items.map((item) => String(item._id));
  const session = neo4jDriver.session();
  try {
    const result = await session.executeWrite(async (tx) => {
      const removedReqs = await tx.run(
        "MATCH (n:AetherRequirement {projectId: $projectId}) WHERE NOT n.id IN $keepIds DETACH DELETE n RETURN count(n) AS removed",
        { projectId, keepIds }
      );
      await reconcileOrphanTraceEdges(tx, projectId, keepIds);
      return Number(removedReqs.records[0]?.get("removed") ?? 0);
    });
    return { keptRequirements: keepIds.length, removedStaleNodes: result };
  } finally {
    await session.close();
  }
}

export async function processGraphSyncOutbox(projectId: string) {
  if (processingProjects.has(projectId)) return;
  processingProjects.add(projectId);
  try {
    const outbox = await GraphSyncOutbox.findOneAndUpdate(
      { projectId, status: { $in: ["pending", "failed"] } },
      { $set: { status: "processing" }, $inc: { attempts: 1 } },
      { returnDocument: "after" }
    ).lean();
    if (!outbox) return;

    const items = await Requirement.find({ projectId, status: "accepted" })
      .select("requirementId description requirementType primaryCategory priority status links version source").lean();
    const graph = approvedGraph(items);
    const nodes = graph.nodes.map((item) => ({
      id: String(item._id),
      requirementId: item.requirementId,
      description: item.description,
      category: item.primaryCategory,
      priority: item.priority,
      version: item.version || 1
    }));

    const session = neo4jDriver.session();
    try {
      await session.executeWrite(async (tx) => {
        // Idempotent upsert so repeated syncs never create duplicate nodes or break accepted code traces.
        const keepIds = nodes.map((n) => n.id);
        await reconcileOrphanTraceEdges(tx, projectId, keepIds);
        await tx.run(
          "MATCH (n:AetherRequirement {projectId: $projectId}) WHERE NOT n.id IN $keepIds DETACH DELETE n",
          { projectId, keepIds }
        );
        if (nodes.length) {
          await tx.run(
            "UNWIND $nodes AS node MERGE (n:AetherRequirement {projectId: $projectId, id: node.id}) SET n += node",
            { projectId, nodes }
          );
        }
        await tx.run(
          "MATCH (:AetherRequirement {projectId: $projectId})-[r:AETHER_LINK]->(:AetherRequirement {projectId: $projectId}) DELETE r",
          { projectId }
        );
        if (graph.edges.length) {
          await tx.run(
            "UNWIND $edges AS edge MATCH (a:AetherRequirement {projectId: $projectId, id: edge.source}), (b:AetherRequirement {projectId: $projectId, id: edge.target}) MERGE (a)-[:AETHER_LINK {type: edge.type}]->(b)",
            { projectId, edges: graph.edges }
          );
        }
      });
    } finally {
      await session.close();
    }

    await Project.updateOne({ _id: projectId }, { $set: { graphProjectionRequested: true } });
    const syncedAt = new Date();
    const done = await GraphSyncOutbox.findOneAndUpdate(
      { projectId },
      {
        $set: {
          status: "synced",
          pendingChangesCount: 0,
          attempts: 0,
          lastError: "",
          lastSyncedAt: syncedAt,
          lastNodeCount: nodes.length,
          lastEdgeCount: graph.edges.length
        }
      },
      { returnDocument: "after" }
    ).lean();
    emitProjectEvent(projectId, "graph_sync_updated", {
      status: "synced",
      lastSyncedAt: syncedAt,
      lastNodeCount: nodes.length,
      lastEdgeCount: graph.edges.length,
      pendingChangesCount: 0
    });
    return done;
  } catch (error) {
    const safeMsg = "Neo4j is unavailable. Changes are saved safely in MongoDB and sync will retry.";
    await GraphSyncOutbox.updateOne(
      { projectId },
      { $set: { status: "failed", lastError: safeMsg } }
    ).catch(() => undefined);
    emitProjectEvent(projectId, "graph_sync_updated", { status: "failed", lastError: safeMsg });
    logger.warn("graph_sync_outbox_failed", { projectId, error });
  } finally {
    processingProjects.delete(projectId);
  }
}

export async function recoverPendingGraphSyncs() {
  const pending = await GraphSyncOutbox.find({ status: { $in: ["pending", "processing"] } }).select("projectId").lean();
  for (const item of pending) {
    await GraphSyncOutbox.updateOne({ projectId: item.projectId }, { $set: { status: "pending" } });
    void processGraphSyncOutbox(String(item.projectId));
  }
}
