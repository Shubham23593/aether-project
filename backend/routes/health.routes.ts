import { Router } from "express";
import mongoose from "mongoose";
import neo4jDriver from "../config/neo4j.js";
import { getAiServiceHealth } from "../services/ai-service.client.js";
import { getQueueInfo } from "../services/job.service.js";
import { GraphSyncOutbox } from "../models/BackgroundJob.js";

const router = Router();

router.get("/", (_req, res) => {
  res.status(200).json({
    success: true,
    message: "Aether API is running",
    timestamp: new Date().toISOString()
  });
});

router.get("/mongodb", (_req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({
    success: connected,
    database: "MongoDB",
    status: connected ? "Connected" : "Disconnected"
  });
});

router.get("/neo4j", async (_req, res) => {
  try {
    await neo4jDriver.verifyConnectivity();
    res.status(200).json({ success: true, database: "Neo4j", status: "Connected" });
  } catch {
    res.status(503).json({ success: false, database: "Neo4j", status: "Disconnected" });
  }
});

router.get("/ai-service", async (_req, res) => {
  try {
    const data = await getAiServiceHealth();
    res.status(200).json({ success: true, data });
  } catch {
    res.status(502).json({ success: false, message: "AI service is unavailable" });
  }
});

router.get("/ready", async (_req, res) => {
  const mongoOk = mongoose.connection.readyState === 1;
  let neo4jOk = false;
  let aiOk = false;
  let failedSyncs = 0;

  await Promise.all([
    neo4jDriver.verifyConnectivity().then(() => { neo4jOk = true; }).catch(() => undefined),
    getAiServiceHealth().then(() => { aiOk = true; }).catch(() => undefined),
    mongoOk
      ? GraphSyncOutbox.countDocuments({ status: "failed" }).then((c) => { failedSyncs = c; }).catch(() => undefined)
      : Promise.resolve()
  ]);

  const queue = getQueueInfo();
  const status = mongoOk ? 200 : 503;
  res.status(status).json({
    success: mongoOk,
    services: {
      mongodb: mongoOk ? "connected" : "disconnected",
      neo4j: neo4jOk ? "connected" : "disconnected",
      aiService: aiOk ? "connected" : "disconnected",
      queue: queue.backend
    },
    queue: { ...queue, failedGraphSyncs: failedSyncs }
  });
});

export default router;
