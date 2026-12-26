import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { logger } from "../utils/logger.js";

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}

export const requestContext: RequestHandler = (req, res, next) => {
  const incoming = req.headers["x-request-id"];
  const requestId = typeof incoming === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(incoming)
    ? incoming
    : randomUUID();
  req.requestId = requestId;
  res.setHeader("x-request-id", requestId);

  const startedAt = Date.now();
  res.on("finish", () => {
    if (req.path === "/api/health" && res.statusCode < 400) return;
    logger.info("http_request", {
      requestId,
      method: req.method,
      path: req.path,
      status: res.statusCode,
      durationMs: Date.now() - startedAt
    });
  });
  next();
};

type Bucket = { count: number; resetAt: number };

export function createRateLimiter(options: { windowMs: number; max: number; label: string }): RequestHandler {
  const buckets = new Map<string, Bucket>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key);
    }
  }, Math.max(60_000, options.windowMs));
  sweep.unref?.();

  return (req, res, next) => {
    if (req.path.startsWith("/api/health")) return next();
    const key = `${options.label}:${req.ip || req.socket.remoteAddress || "unknown"}`;
    const now = Date.now();
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }
    existing.count++;
    if (existing.count > options.max) {
      const retryAfter = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        success: false,
        code: "RATE_LIMITED",
        message: "Too many requests. Please wait a moment and retry.",
        requestId: req.requestId
      });
      return;
    }
    next();
  };
}
