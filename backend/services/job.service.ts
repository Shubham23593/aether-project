import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { BackgroundJob } from "../models/BackgroundJob.js";
import DocumentModel from "../models/Document.js";
import { logger } from "../utils/logger.js";
import { HttpError } from "../utils/http-error.js";

export type JobType = "document_index" | "requirement_extract" | "codebase_analysis" | "graph_sync";

type JobHandlerContext = {
  jobId: string;
  projectId: string;
  userId: string;
  payload: Record<string, unknown>;
  updateProgress: (stage: string, progress: number) => Promise<void>;
  isCancelled: () => Promise<boolean>;
};

type JobHandler = (ctx: JobHandlerContext) => Promise<Record<string, unknown> | void>;

export const projectEvents = new EventEmitter();
projectEvents.setMaxListeners(100);

export function emitProjectEvent(projectId: string, event: string, data: unknown) {
  projectEvents.emit(`project:${projectId}`, { event, data, ts: new Date().toISOString() });
}

const handlers = new Map<JobType, JobHandler>();
const activeJobs = new Set<string>();
const LEASE_MS = 10 * 60 * 1000;
const MAX_CONCURRENCY = 2;

export function registerJobHandler(type: JobType, handler: JobHandler) {
  handlers.set(type, handler);
}

export function getQueueInfo() {
  return {
    backend: process.env.REDIS_URL ? "mongodb-durable-local (REDIS_URL configured, BullMQ adapter not installed)" : "mongodb-durable-local",
    activeCount: activeJobs.size,
    maxConcurrency: MAX_CONCURRENCY,
    redisConfigured: Boolean(process.env.REDIS_URL)
  };
}

export async function enqueueJob(input: {
  projectId: string;
  userId: string;
  type: JobType;
  payload: Record<string, unknown>;
  dedupeKey?: string;
  maxAttempts?: number;
}) {
  if (!mongoose.isValidObjectId(input.projectId) || !mongoose.isValidObjectId(input.userId)) {
    throw new HttpError(400, "Invalid project or user ID");
  }
  const dedupeKey = input.dedupeKey || "";
  if (dedupeKey) {
    const existing = await BackgroundJob.findOne({
      projectId: input.projectId,
      dedupeKey,
      status: { $in: ["queued", "running"] }
    }).lean();
    if (existing) {
      return existing;
    }
  }

  const jobId = randomUUID();
  const job = await BackgroundJob.create({
    jobId,
    projectId: input.projectId,
    userId: input.userId,
    type: input.type,
    status: "queued",
    stage: "Queued",
    progress: 0,
    attempts: 0,
    maxAttempts: input.maxAttempts ?? 3,
    dedupeKey,
    payload: input.payload,
    nextRunAt: new Date()
  });

  emitProjectEvent(input.projectId, "job_updated", formatJob(job.toObject()));
  setImmediate(() => { void drainQueue(); });
  return job.toObject();
}

export function formatJob(job: Record<string, any>) {
  return {
    jobId: job.jobId,
    projectId: String(job.projectId),
    type: job.type,
    status: job.status,
    stage: job.stage || "",
    progress: Number(job.progress || 0),
    attempts: Number(job.attempts || 0),
    maxAttempts: Number(job.maxAttempts || 3),
    errorMessage: job.errorMessage || "",
    result: job.result || null,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt
  };
}

async function setDocStage(payload: Record<string, unknown>, stage: string, status: string, error?: string, jobId?: string) {
  const docIds = Array.isArray(payload.documentIds)
    ? payload.documentIds.filter((id): id is string => typeof id === "string" && mongoose.isValidObjectId(id))
    : typeof payload.documentId === "string" && mongoose.isValidObjectId(payload.documentId)
      ? [payload.documentId]
      : [];
  if (!docIds.length) return;
  await DocumentModel.updateMany(
    { _id: { $in: docIds } },
    {
      $set: {
        processingStage: stage,
        processingStatus: status,
        ...(error !== undefined ? { processingError: error } : {}),
        ...(jobId ? { lastJobId: jobId } : {})
      }
    }
  ).catch(() => undefined);
}

async function runSingleJob(job: Record<string, any>) {
  const jobId = String(job.jobId);
  const projectId = String(job.projectId);
  const handler = handlers.get(job.type as JobType);
  if (!handler) {
    await BackgroundJob.updateOne({ jobId }, {
      $set: { status: "failed", stage: "Failed", errorMessage: `No worker registered for job type: ${job.type}`, finishedAt: new Date(), leaseUntil: null }
    });
    return;
  }

  activeJobs.add(jobId);
  try {
    await setDocStage(job.payload || {}, job.stage || "Processing", "processing", "", jobId);
    const updateProgress = async (stage: string, progress: number) => {
      const bounded = Math.max(0, Math.min(100, Math.round(progress)));
      const updated = await BackgroundJob.findOneAndUpdate(
        { jobId },
        { $set: { stage, progress: bounded, leaseUntil: new Date(Date.now() + LEASE_MS) } },
        { returnDocument: "after" }
      ).lean();
      if (updated) {
        emitProjectEvent(projectId, "job_updated", formatJob(updated));
      }
      await setDocStage(job.payload || {}, stage, "processing", "", jobId);
    };
    const isCancelled = async () => {
      const doc = await BackgroundJob.findOne({ jobId }).select("cancelRequested").lean();
      return Boolean(doc?.cancelRequested);
    };

    const result = await handler({
      jobId,
      projectId,
      userId: String(job.userId),
      payload: (job.payload || {}) as Record<string, unknown>,
      updateProgress,
      isCancelled
    });

    if (await isCancelled()) {
      const cancelled = await BackgroundJob.findOneAndUpdate(
        { jobId },
        { $set: { status: "cancelled", stage: "Cancelled", finishedAt: new Date(), leaseUntil: null } },
        { returnDocument: "after" }
      ).lean();
      await setDocStage(job.payload || {}, "Cancelled", "cancelled", "", jobId);
      if (cancelled) emitProjectEvent(projectId, "job_updated", formatJob(cancelled));
      return;
    }

    const done = await BackgroundJob.findOneAndUpdate(
      { jobId },
      { $set: { status: "completed", stage: "Completed", progress: 100, result: result || null, errorMessage: "", finishedAt: new Date(), leaseUntil: null } },
      { returnDocument: "after" }
    ).lean();
    await setDocStage(job.payload || {}, "Completed", "completed", "", jobId);
    if (done) emitProjectEvent(projectId, "job_updated", formatJob(done));
  } catch (error) {
    const rawMsg = error instanceof HttpError ? error.message : error instanceof Error ? error.message : "Processing failed";
    const safeMsg = rawMsg.slice(0, 300);
    const shouldRetry = Number(job.attempts) < Number(job.maxAttempts || 3)
      && !(error instanceof HttpError && error.statusCode >= 400 && error.statusCode < 500 && error.statusCode !== 429);

    if (shouldRetry) {
      const baseMs = 5_000 * Math.pow(2, Math.max(0, Number(job.attempts) - 1));
      const jitter = Math.floor(Math.random() * 2_000);
      const nextRunAt = new Date(Date.now() + Math.min(baseMs + jitter, 60_000));
      const requeued = await BackgroundJob.findOneAndUpdate(
        { jobId },
        { $set: { status: "queued", stage: `Retrying (attempt ${Number(job.attempts) + 1})`, errorMessage: safeMsg, nextRunAt, leaseUntil: null } },
        { returnDocument: "after" }
      ).lean();
      if (requeued) emitProjectEvent(projectId, "job_updated", formatJob(requeued));
      setTimeout(() => { void drainQueue(); }, Math.min(baseMs + jitter, 60_000)).unref?.();
    } else {
      const failed = await BackgroundJob.findOneAndUpdate(
        { jobId },
        { $set: { status: "failed", stage: "Failed", errorMessage: safeMsg, finishedAt: new Date(), leaseUntil: null } },
        { returnDocument: "after" }
      ).lean();
      await setDocStage(job.payload || {}, "Failed", "failed", safeMsg, jobId);
      if (failed) emitProjectEvent(projectId, "job_updated", formatJob(failed));
    }
    logger.warn("background_job_error", { jobId, type: job.type, projectId, retry: shouldRetry, error: safeMsg });
  } finally {
    activeJobs.delete(jobId);
    setImmediate(() => { void drainQueue(); });
  }
}

let draining = false;
export async function drainQueue() {
  if (draining) return;
  draining = true;
  try {
    while (activeJobs.size < MAX_CONCURRENCY) {
      const now = new Date();
      const job = await BackgroundJob.findOneAndUpdate(
        { status: "queued", nextRunAt: { $lte: now }, cancelRequested: { $ne: true } },
        {
          $set: { status: "running", startedAt: now, leaseUntil: new Date(now.getTime() + LEASE_MS), stage: "Starting" },
          $inc: { attempts: 1 }
        },
        { sort: { createdAt: 1 }, returnDocument: "after" }
      ).lean();
      if (!job) break;
      void runSingleJob(job);
    }
  } finally {
    draining = false;
  }
}

export async function recoverStaleJobs() {
  const now = new Date();
  const recovered = await BackgroundJob.updateMany(
    { status: "running", leaseUntil: { $lt: now } },
    { $set: { status: "queued", stage: "Recovered after restart", nextRunAt: now, leaseUntil: null } }
  );
  if (recovered.modifiedCount > 0) {
    logger.info("recovered_stale_jobs", { count: recovered.modifiedCount });
  }
  void drainQueue();
}

export async function listProjectJobs(projectId: string, limit = 20) {
  const jobs = await BackgroundJob.find({ projectId }).sort({ createdAt: -1 }).limit(Math.min(50, Math.max(1, limit))).lean();
  return jobs.map(formatJob);
}

export async function getProjectJob(projectId: string, jobId: string) {
  const job = await BackgroundJob.findOne({ projectId, jobId }).lean();
  if (!job) throw new HttpError(404, "Job not found");
  return formatJob(job);
}

export async function cancelProjectJob(projectId: string, jobId: string) {
  const job = await BackgroundJob.findOneAndUpdate(
    { projectId, jobId, status: { $in: ["queued", "running"] } },
    { $set: { cancelRequested: true, stage: "Cancelling…" } },
    { returnDocument: "after" }
  ).lean();
  if (!job) throw new HttpError(404, "Active job not found");
  if (job.status === "queued") {
    const cancelled = await BackgroundJob.findOneAndUpdate(
      { jobId },
      { $set: { status: "cancelled", stage: "Cancelled", finishedAt: new Date() } },
      { returnDocument: "after" }
    ).lean();
    if (cancelled) {
      emitProjectEvent(projectId, "job_updated", formatJob(cancelled));
      return formatJob(cancelled);
    }
  }
  emitProjectEvent(projectId, "job_updated", formatJob(job));
  return formatJob(job);
}

export async function retryProjectJob(projectId: string, jobId: string) {
  const job = await BackgroundJob.findOneAndUpdate(
    { projectId, jobId, status: { $in: ["failed", "cancelled"] } },
    {
      $set: {
        status: "queued",
        stage: "Queued for retry",
        progress: 0,
        errorMessage: "",
        cancelRequested: false,
        attempts: 0,
        nextRunAt: new Date(),
        finishedAt: null,
        leaseUntil: null
      }
    },
    { returnDocument: "after" }
  ).lean();
  if (!job) throw new HttpError(404, "Failed or cancelled job not found");
  emitProjectEvent(projectId, "job_updated", formatJob(job));
  setImmediate(() => { void drainQueue(); });
  return formatJob(job);
}

let workerInterval: NodeJS.Timeout | undefined;
export function startJobWorkerLoop() {
  if (workerInterval) return;
  workerInterval = setInterval(() => {
    void recoverStaleJobs();
  }, 30_000);
  workerInterval.unref?.();
}

export function stopJobWorkerLoop() {
  if (workerInterval) {
    clearInterval(workerInterval);
    workerInterval = undefined;
  }
}
