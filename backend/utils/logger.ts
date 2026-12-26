const SENSITIVE_KEY = /(password|token|secret|apikey|api_key|authorization|cookie|privatekey|private_key|uri|connectionstring)/i;

export function redactString(value: string): string {
  return value
    .replace(/mongodb(?:\+srv)?:\/\/[^@\s]+@/gi, "mongodb://[REDACTED]@")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|AQ\.[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_KEY]")
    .replace(/((?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[REDACTED]");
}

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[depth-limit]";
  if (typeof value === "string") return redactString(value);
  if (value instanceof Error) {
    return { name: value.name, message: redactString(value.message) };
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? "[REDACTED]" : sanitizeValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function minLevel(): Level {
  const configured = (process.env.LOG_LEVEL || "info").toLowerCase();
  if (configured === "debug" || configured === "warn" || configured === "error") return configured;
  return "info";
}

function emit(level: Level, message: string, meta?: Record<string, unknown>) {
  if (ORDER[level] < ORDER[minLevel()]) return;
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redactString(message),
    ...(meta ? (sanitizeValue(meta) as Record<string, unknown>) : {})
  };
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (msg: string, meta?: Record<string, unknown>) => emit("debug", msg, meta),
  info: (msg: string, meta?: Record<string, unknown>) => emit("info", msg, meta),
  warn: (msg: string, meta?: Record<string, unknown>) => emit("warn", msg, meta),
  error: (msg: string, meta?: Record<string, unknown>) => emit("error", msg, meta)
};
