import "dotenv/config";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { env } from "./config/env.js";
import connectDB from "./config/database.js";
import neo4jDriver from "./config/neo4j.js";
import { requestContext, createRateLimiter } from "./middleware/security.middleware.js";
import { errorHandler } from "./middleware/error.middleware.js";
import { logger } from "./utils/logger.js";
import healthRoutes from "./routes/health.routes.js";
import authRoutes from "./routes/auth.routes.js";
import projectRoutes from "./routes/project.routes.js";
import documentRoutes from "./routes/document.routes.js";
import documentChunkRoutes from "./routes/documentChunk.routes.js";
import requirementRoutes from "./routes/requirement.routes.js";
import ragRoutes from "./routes/rag.routes.js";
import githubRoutes from "./routes/github.routes.js";
import activityRoutes from "./routes/activity.routes.js";
import jobRoutes from "./routes/job.routes.js";
import { mcpAgentRouter, mcpProjectRouter } from "./routes/mcp.routes.js";
import { prepareDocumentChunkStorage, indexProjectDocument } from "./services/documentChunk.service.js";
import { extractProjectRequirements } from "./services/requirement.service.js";
import { startCodebaseAnalysis } from "./services/codebase.service.js";
import { recoverStaleJobs, registerJobHandler, startJobWorkerLoop, stopJobWorkerLoop } from "./services/job.service.js";
import { processGraphSyncOutbox, recoverPendingGraphSyncs } from "./services/neo4j-sync.service.js";

const app = express();

app.use(helmet());
app.use(cors({ origin: env.FRONTEND_URL, credentials: true }));
app.use(requestContext);

// Preserve raw body solely for GitHub webhook HMAC signature verification.
app.use("/api/github/webhooks", express.json({
  limit: "2mb",
  verify: (req, _res, buf) => {
    (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
  }
}));
app.use(express.json({ limit: "1mb" }));

// Rate limiters (relaxed globally for smooth UI polling, stricter on auth/pairing).
app.use("/api/auth", createRateLimiter({ windowMs: 15 * 60_000, max: 60, label: "auth" }));
app.use("/api/activity/pair/exchange", createRateLimiter({ windowMs: 15 * 60_000, max: 30, label: "pair" }));
app.use("/api", createRateLimiter({ windowMs: 60_000, max: env.RATE_LIMIT_MAX, label: "api" }));

app.use("/api/github", githubRoutes);
app.use("/api/activity", activityRoutes);
app.use("/api/mcp", mcpAgentRouter);
app.use("/api/health", healthRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/projects", mcpProjectRouter);
app.use("/api/projects", jobRoutes);
app.use("/api/projects", projectRoutes);
app.use("/api/projects", documentRoutes);
app.use("/api/projects", requirementRoutes);
app.use("/api/projects", ragRoutes);
app.use("/api/document-chunks", documentChunkRoutes);

app.use((req, res) => {
  res.status(404).json({ success: false, code: "NOT_FOUND", message: "Route not found", requestId: req.requestId });
});
app.use(errorHandler);

function registerWorkers() {
  registerJobHandler("document_index", async ({ projectId, userId, payload, updateProgress }) => {
    const documentId = String(payload.documentId || "");
    await updateProgress("Chunking & embedding", 35);
    const result = await indexProjectDocument(projectId, documentId, userId);
    await updateProgress("Indexed", 95);
    return { totalChunks: result.totalChunks, documentId };
  });
  registerJobHandler("requirement_extract", async ({ projectId, userId, payload, updateProgress }) => {
    const documentIds = Array.isArray(payload.documentIds) ? payload.documentIds.map(String) : [];
    await updateProgress("Extracting requirements", 30);
    const result = await extractProjectRequirements(projectId, userId, documentIds);
    await updateProgress("Saved for review", 95);
    return { count: result.requirements.length, extractionId: result.extraction.extractionId };
  });
  registerJobHandler("codebase_analysis", async ({ projectId, userId, updateProgress }) => {
    await updateProgress("Starting repository analysis", 25);
    const result = await startCodebaseAnalysis(projectId, userId);
    return result;
  });
  registerJobHandler("graph_sync", async ({ projectId, updateProgress }) => {
    await updateProgress("Syncing Intent Graph to Neo4j", 50);
    await processGraphSyncOutbox(projectId);
    return { synced: true };
  });
}

async function startServer() {
  await connectDB();
  await prepareDocumentChunkStorage();
  registerWorkers();
  startJobWorkerLoop();
  void recoverStaleJobs();
  void recoverPendingGraphSyncs();

  try {
    await neo4jDriver.verifyConnectivity();
    logger.info("neo4j_connected");
  } catch (error) {
    const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
    logger.warn("neo4j_connection_failed", { code });
  }

  const server = app.listen(env.PORT, () => {
    logger.info("server_started", { port: env.PORT, env: env.NODE_ENV });
  });

  const closeServer = () => {
    stopJobWorkerLoop();
    server.close(() => {
      void neo4jDriver.close().finally(() => process.exit(0));
    });
  };
  process.once("SIGINT", closeServer);
  process.once("SIGTERM", closeServer);
}

startServer().catch(async (error: unknown) => {
  logger.error("server_startup_failed", { error });
  await neo4jDriver.close().catch(() => undefined);
  process.exitCode = 1;
});
