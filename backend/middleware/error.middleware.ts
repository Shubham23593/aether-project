import type { ErrorRequestHandler } from "express";
import multer from "multer";
import { HttpError } from "../utils/http-error.js";
import { logger } from "../utils/logger.js";

function statusToCode(status: number): string {
  if (status === 400) return "BAD_REQUEST";
  if (status === 401) return "UNAUTHORIZED";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 409) return "CONFLICT";
  if (status === 413) return "PAYLOAD_TOO_LARGE";
  if (status === 422) return "UNPROCESSABLE_ENTITY";
  if (status === 429) return "RATE_LIMITED";
  if (status === 502) return "UPSTREAM_ERROR";
  if (status === 503) return "SERVICE_UNAVAILABLE";
  return "INTERNAL_ERROR";
}

export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const requestId = req.requestId;

  if (error instanceof HttpError) {
    res.status(error.statusCode).json({
      success: false,
      code: statusToCode(error.statusCode),
      message: error.message,
      ...(requestId ? { requestId } : {})
    });
    return;
  }

  if (error instanceof SyntaxError && (error as SyntaxError & { status?: number }).status === 400) {
    res.status(400).json({
      success: false,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON",
      ...(requestId ? { requestId } : {})
    });
    return;
  }

  if (error?.status === 413 || error?.type === "entity.too.large") {
    res.status(413).json({
      success: false,
      code: "PAYLOAD_TOO_LARGE",
      message: "Request payload is too large",
      ...(requestId ? { requestId } : {})
    });
    return;
  }

  if (error?.name === "ValidationError") {
    res.status(400).json({
      success: false,
      code: "VALIDATION_ERROR",
      message: "Please check the submitted fields and try again",
      ...(requestId ? { requestId } : {})
    });
    return;
  }

  if (error?.code === 11000) {
    res.status(409).json({
      success: false,
      code: "DUPLICATE_RECORD",
      message: "A record with that value already exists",
      ...(requestId ? { requestId } : {})
    });
    return;
  }

  if (error instanceof multer.MulterError) {
    const statusCode = error.code === "LIMIT_FILE_SIZE" ? 413 : 400;
    const message = error.code === "LIMIT_FILE_SIZE"
      ? "File size must be 10 MB or less"
      : "The uploaded file could not be accepted";
    res.status(statusCode).json({
      success: false,
      code: statusToCode(statusCode),
      message,
      ...(requestId ? { requestId } : {})
    });
    return;
  }

  logger.error("unhandled_error", { requestId, path: req.path, method: req.method, error });
  res.status(500).json({
    success: false,
    code: "INTERNAL_ERROR",
    message: "Something went wrong on the server. Please try again.",
    ...(requestId ? { requestId } : {})
  });
};
