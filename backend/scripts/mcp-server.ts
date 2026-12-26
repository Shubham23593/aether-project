import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { loadCredential, readProfileMeta, redactForStderr, validateTrustedApiUrl } from "./mcp-credentials.js";

// Reserve stdout exclusively for MCP JSON-RPC protocol messages; log diagnostics to stderr only.
function logStderr(level: "info" | "warn" | "error", message: string) {
  process.stderr.write(`[aether-mcp:${level}] ${redactForStderr(message)}\n`);
}

function resolveProfileAndEndpoint(): { profileName: string; apiUrl: string; clientLabel: string } {
  const argIdx = process.argv.indexOf("--profile");
  const cliProfile = argIdx >= 0 && typeof process.argv[argIdx + 1] === "string" ? process.argv[argIdx + 1]!.trim() : "";
  const profileName = (cliProfile || process.env.AETHER_MCP_PROFILE || "default").trim();
  const meta = readProfileMeta(profileName);
  const rawApi = (process.env.AETHER_MCP_API_URL || meta?.apiUrl || "http://localhost:5000/api").trim();
  const apiUrl = validateTrustedApiUrl(rawApi);
  const clientLabel = (process.env.AETHER_MCP_CLIENT_LABEL || meta?.clientType || "mcp-stdio-client").trim().slice(0, 120);
  return { profileName, apiUrl, clientLabel };
}

type BackendToolResponse = {
  success?: boolean;
  message?: string;
  data?: {
    ok: boolean;
    code: string;
    summary: string;
    data: Record<string, unknown>;
  };
};

const { profileName, apiUrl, clientLabel } = resolveProfileAndEndpoint();
const REQUEST_TIMEOUT_MS = 20_000;
let activeSessionId = "";
let heartbeatTimer: NodeJS.Timeout | undefined;
let shuttingDown = false;

function getTokenOrThrow(): string {
  const token = loadCredential(profileName);
  if (!token) {
    throw new Error(
      `No credential found for MCP profile "${profileName}". Run the pairing command or set AETHER_MCP_TOKEN in your private environment.`
    );
  }
  return token;
}

function makeAbortSignal(external?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return external ? AbortSignal.any([timeout, external]) : timeout;
}

async function callBackendTool(toolName: string, args: Record<string, unknown>, externalSignal?: AbortSignal) {
  let token: string;
  try {
    token = getTokenOrThrow();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "MCP credential missing";
    return {
      isError: true,
      content: [{ type: "text" as const, text: msg }],
      structuredContent: { ok: false, code: "ACCESS_REVOKED", summary: msg, data: { code: "ACCESS_REVOKED", message: msg } }
    };
  }

  try {
    const response = await fetch(`${apiUrl}/mcp/tools/${encodeURIComponent(toolName)}`, {
      method: "POST",
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-Aether-Client-Label": clientLabel,
        ...(activeSessionId ? { "X-Aether-Session-Id": activeSessionId } : {})
      },
      body: JSON.stringify({ arguments: args }),
      signal: makeAbortSignal(externalSignal)
    });

    const body = (await response.json().catch(() => ({}))) as BackendToolResponse;
    if (response.status === 429) {
      const msg = "RATE_LIMITED: Too many MCP requests. Wait briefly before retrying.";
      return {
        isError: true,
        content: [{ type: "text" as const, text: msg }],
        structuredContent: { ok: false, code: "RATE_LIMITED", summary: msg, data: { code: "RATE_LIMITED", message: msg } }
      };
    }

    if (response.status === 401 || response.status === 403) {
      const msg = body.message || "ACCESS_REVOKED: MCP credential rejected, expired, or revoked.";
      return {
        isError: true,
        content: [{ type: "text" as const, text: msg }],
        structuredContent: { ok: false, code: "ACCESS_REVOKED", summary: msg, data: { code: "ACCESS_REVOKED", message: msg } }
      };
    }

    const result = body.data;
    if (!result) {
      const msg = body.message || `SERVICE_UNAVAILABLE: Unexpected backend response (${response.status}).`;
      return {
        isError: true,
        content: [{ type: "text" as const, text: msg }],
        structuredContent: { ok: false, code: "SERVICE_UNAVAILABLE", summary: msg, data: { code: "SERVICE_UNAVAILABLE", message: msg } }
      };
    }

    return {
      isError: !result.ok,
      content: [{ type: "text" as const, text: result.summary }],
      structuredContent: result
    };
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError");
    const code = isAbort ? "SERVICE_UNAVAILABLE" : "SERVICE_UNAVAILABLE";
    const msg = isAbort
      ? "Request timed out or was cancelled before Aether responded."
      : `Could not reach Aether backend (${err instanceof Error ? err.message : "network error"}).`;
    logStderr("warn", `${toolName} failed: ${msg}`);
    return {
      isError: true,
      content: [{ type: "text" as const, text: msg }],
      structuredContent: { ok: false, code, summary: msg, data: { code, message: msg } }
    };
  }
}

async function sendHeartbeat() {
  try {
    const token = loadCredential(profileName);
    if (!token) return;
    const res = await fetch(`${apiUrl}/mcp/session/heartbeat`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...(activeSessionId ? { sessionId: activeSessionId } : {}), clientLabel }),
      signal: AbortSignal.timeout(8_000)
    });
    if (!res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { data?: { sessionId?: string } };
    if (body.data?.sessionId) activeSessionId = body.data.sessionId;
  } catch {
    // Heartbeat failures are non-fatal; tool calls verify access per request.
  }
}

async function closeSession() {
  if (!activeSessionId) return;
  try {
    const token = loadCredential(profileName);
    if (!token) return;
    await fetch(`${apiUrl}/mcp/session/close`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ sessionId: activeSessionId }),
      signal: AbortSignal.timeout(4_000)
    });
  } catch {
    // Ignore close errors during shutdown.
  }
}

const server = new McpServer({
  name: "aether-mcp",
  version: "1.0.0"
});

const taskIdSchema = z.string().trim().regex(/^tsk_[A-Za-z0-9_-]{8,40}$/).describe("Server-issued Aether task ID (starts with tsk_).");

server.registerTool(
  "aether_request_task_context",
  {
    title: "Request Task Context Approval",
    description: "Create an idempotent task context review request in Aether for human approval. Returns only taskId, status, review link, and next action. Never returns project content.",
    inputSchema: {
      task: z.string().trim().min(3).max(1000).describe("Short description of the coding task."),
      requestId: z.string().trim().min(3).max(120).describe("Unique idempotency key for this task request."),
      requirementHints: z.array(z.string().trim().min(1).max(60)).max(15).optional().describe("Optional requirement IDs such as REQ-001.")
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_request_task_context", args, extra.signal)
);

server.registerTool(
  "aether_get_task_status",
  {
    title: "Get Task Context Approval Status",
    description: "Check whether a task context request is pending_review, approved, rejected, stale, expired, or revoked. Does not return preview contents.",
    inputSchema: { taskId: taskIdSchema },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_get_task_status", args, extra.signal)
);

server.registerTool(
  "aether_get_task_context",
  {
    title: "Get Approved Task Context Package",
    description: "Retrieve the frozen, human-approved context snapshot for a task, including requirements, approved criteria, constraints, document excerpts, code references, trace links, warnings, and omissions.",
    inputSchema: { taskId: taskIdSchema },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_get_task_context", args, extra.signal)
);

server.registerTool(
  "aether_get_requirements",
  {
    title: "Get Approved Requirements",
    description: "List approved requirement versions, approved acceptance criteria, and dependencies strictly inside an approved task snapshot.",
    inputSchema: {
      taskId: taskIdSchema,
      requirementId: z.string().trim().max(60).optional().describe("Optional requirement ID filter (e.g. REQ-001)."),
      cursor: z.number().int().min(0).max(500).optional().describe("Pagination offset."),
      limit: z.number().int().min(1).max(25).optional().describe("Max requirements to return (1-25).")
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_get_requirements", args, extra.signal)
);

server.registerTool(
  "aether_get_architecture_rules",
  {
    title: "Get Approved Architecture Rules & Constraints",
    description: "Retrieve reviewed constraints and non-functional/security rules with source citations from an approved task snapshot.",
    inputSchema: { taskId: taskIdSchema },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_get_architecture_rules", args, extra.signal)
);

server.registerTool(
  "aether_search_documents",
  {
    title: "Search Approved Document Excerpts",
    description: "Search only the human-approved document excerpts frozen in this task snapshot. Never expands scope.",
    inputSchema: {
      taskId: taskIdSchema,
      query: z.string().trim().min(2).max(300).describe("Search query."),
      limit: z.number().int().min(1).max(12).optional().describe("Max excerpts to return (1-12).")
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_search_documents", args, extra.signal)
);

server.registerTool(
  "aether_search_codebase",
  {
    title: "Search Approved Codebase References",
    description: "Search only approved file paths, symbol summaries, and dependency references frozen in this task snapshot. Does not perform local filesystem reads.",
    inputSchema: {
      taskId: taskIdSchema,
      query: z.string().trim().min(2).max(300).describe("Search query."),
      limit: z.number().int().min(1).max(30).optional().describe("Max results per category (1-30).")
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_search_codebase", args, extra.signal)
);

server.registerTool(
  "aether_get_trace_links",
  {
    title: "Get Accepted Trace Links",
    description: "Return accepted requirement-to-code trace links, source locations, analyzed revision, and matching evidence from an approved task snapshot. Rejected links are excluded.",
    inputSchema: {
      taskId: taskIdSchema,
      requirementId: z.string().trim().max(60).optional().describe("Optional requirement ID filter.")
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true }
  },
  async (args, extra) => callBackendTool("aether_get_trace_links", args, extra.signal)
);

async function shutdown(reason: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  logStderr("info", `Shutting down (${reason})`);
  await closeSession();
  await server.close().catch(() => undefined);
  process.exit(0);
}

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  logStderr("info", `Connected on stdio (profile="${profileName}", api="${apiUrl}")`);
  void sendHeartbeat();
  heartbeatTimer = setInterval(() => { void sendHeartbeat(); }, 60_000);
  heartbeatTimer.unref?.();

  process.once("SIGINT", () => { void shutdown("SIGINT"); });
  process.once("SIGTERM", () => { void shutdown("SIGTERM"); });
  process.stdin.once("close", () => { void shutdown("stdin-close"); });
}

main().catch((err) => {
  logStderr("error", err instanceof Error ? err.message : "Fatal MCP startup error");
  process.exit(1);
});
