import { z } from "zod";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  FRONTEND_URL: z.string().url().default("http://localhost:3000"),
  PORT: z.coerce.number().int().positive().default(5000),
  GITHUB_APP_ID: z.string().optional(),
  GITHUB_APP_SLUG: z.string().optional(),
  GITHUB_CLIENT_ID: z.string().optional(),
  GITHUB_CLIENT_SECRET: z.string().optional(),
  GITHUB_PRIVATE_KEY_PATH: z.string().optional(),
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
  BACKEND_URL: z.string().url().default("http://localhost:5000"),
  NEO4J_URI: z.string().min(1, "NEO4J_URI is required"),
  NEO4J_USERNAME: z.string().min(1, "NEO4J_USERNAME is required"),
  NEO4J_PASSWORD: z.string().min(1, "NEO4J_PASSWORD is required"),
  REDIS_URL: z.string().optional(),
  STORAGE_PROVIDER: z.enum(["local", "s3"]).default("local"),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  RATE_LIMIT_MAX: z.coerce.number().int().min(30).max(10000).default(300),
  EVENT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  MCP_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(30),
  MCP_TASK_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(24),
  MCP_MAX_RESPONSE_BYTES: z.coerce.number().int().min(16384).max(524288).default(131072),
  MCP_RATE_LIMIT_PER_MIN: z.coerce.number().int().min(10).max(600).default(60)
});

const result = envSchema.safeParse(process.env);
if (!result.success) {
  const missing = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
  throw new Error(`Backend configuration is invalid: ${missing}. Copy .env.example to .env and fill in the values.`);
}

export const env = result.data;
