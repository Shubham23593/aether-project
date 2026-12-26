# Aether Phase 5 Implementation Checklist

MCP Server (local stdio) and AI Coding Agent Integration with human-approved task context disclosure.

- [x] Inspect git status, uncommitted Phase 1–4 work, directory layout, package versions, and official MCP/client docs
- [x] Install and pin compatible `@modelcontextprotocol/sdk` (`1.32.3`, supports `zod ^4.0`) in `backend/package.json`
- [x] Add MongoDB models in `backend/models/Mcp.ts` (connections, pairing challenges, task requests, frozen snapshots, sessions, tool audits)
- [x] Add scoped MCP auth, pairing, revocation, and credential-separation service (`backend/services/mcp-auth.service.ts`)
- [x] Add real-data context builder, freshness verification, redaction, and approval workflow (`backend/services/mcp-context.service.ts`)
- [x] Add shared Zod-validated handlers for all 8 MCP tools (`backend/services/mcp-tools.service.ts`)
- [x] Add tightly scoped `/api/mcp/*` agent routes and human-only `/api/projects/:projectId/mcp/*` routes (`backend/routes/mcp.routes.ts`) and mount in `backend/server.ts`
- [x] Add OS credential helper, pairing CLI, and standalone local stdio MCP server (`backend/scripts/mcp-credentials.ts`, `backend/scripts/mcp-pair.ts`, `backend/scripts/mcp-server.ts`)
- [x] Add `mcp:pair` and `mcp:start` scripts to `backend/package.json`
- [x] Extend Integrations UI with AI Agents section (`frontend/src/components/McpAgentsWorkspace.js`), Overview pending review indicator, notifications, and deep-link restoration
- [x] Update `backend/.env.example` with optional MCP placeholders only (leave `.env` untouched)
- [x] Write `docs/MCP_INTEGRATION.md` with PowerShell commands, Antigravity/Cursor/Claude Code secret-free configs, agent prompt instructions, and 13-scenario manual verification checklist
- [x] Run static checks only (`tsc`, `eslint`, `next build`, `git status`/`git diff`) and verify directory structure is unchanged
