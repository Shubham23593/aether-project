# Aether Phase 1–4 Hardening & Redesign Checklist

> Generated from actual repository inspection before refactoring.
> Note: Automated E2E/live testing is explicitly skipped per user request (`testing me karto`); compilation/lint checks are used for static verification.

## Baseline Status Classification

| Area | Status | Notes |
| --- | --- | --- |
| Existing folder structure & separation (JS frontend, TS backend, Python AI, VS Code ext) | Already implemented | Preserved 100%; zero new directories created. |
| Auth (JWT), project creation, ownership checks | Already implemented | Hardened with request IDs, rate limiting, redaction, structured logging. |
| Document upload (PDF/DOCX/TXT/MD), parsing, chunking, E5 embeddings | Partially implemented | Missing SHA-256 duplicate check, magic-byte validation, scanned PDF detection, download, replace/versioning, delete impact preview. |
| RAG Q&A + local cosine fallback | Partially implemented | Missing hybrid lexical+semantic reranking, document scoping, persisted conversation history, prompt-injection hardening. |
| Background processing queue | Missing | Long-running extraction/indexing previously held HTTP requests open. Adding durable MongoDB-backed job queue + SSE + polling fallback (Redis/BullMQ optional via `REDIS_URL`). |
| Requirement extraction & Gemini fallback pool | Already implemented | `gemini_client.py` has v1beta, 6-model fallback, cooldowns, parallel 2-worker batches. |
| Requirements UI at scale (160+ items) | Partially implemented | Oversized cards replaced with compact paginated data table, filters, sorting, bulk actions, CSV/JSON export, slide-over detail panel. |
| Requirement structured fields (title, acceptance criteria, merge/split, restore version, optimistic lock) | Missing | Adding backward-compatible optional fields & APIs. |
| Intent Graph & Neo4j sync | Partially implemented | Manual sync only; adding durable outbox auto-sync, stale detection, retry/repair, enhanced React Flow controls. |
| GitHub App integration & AST analysis (`ts`/`js`/`py`/`java`) | Partially implemented | Adding raw-body HMAC webhook handler + delivery dedupe, nested File Explorer API, Symbols API, Analysis History, manual/stale trace management. |
| Tree-sitter parsers | Blocked by existing constraints | Native C++ `tree-sitter` avoided to preserve Windows build reliability; existing `typescript`, `@lezer/python`, `java-parser` preserved. |
| OCR for scanned PDFs | Requires external configuration | Local Tesseract binary not installed; scanned PDFs are explicitly detected and reported clearly. |
| Redis / BullMQ multi-worker queue | Requires external configuration | Placeholder `REDIS_URL` documented; durable MongoDB job queue runs out-of-the-box without requiring Redis locally. |
| S3-compatible object storage | Requires external configuration | Optional storage abstraction interface provided; local disk storage remains default. |
| VS Code extension + 1-click pairing + repo mismatch | Partially implemented | Adding offline bounded queue, event ID idempotency, Workspace Trust check, content-level secret redaction, branch-change tracking, privacy toggle. |
| Frontend multi-view architecture (no single giant page) | Missing | Redesigning `/projects/[projectId]?view=overview|documents|requirements|intent-graph|codebase|activity|integrations|settings` with collapsible sidebar, dark/light theme, Ctrl+K search, notifications, zero Phase jargon. |
| Global search (`Ctrl+K`) | Missing | Adding project-scoped backend search API + modal UI. |
| Project Settings & Integrations views | Missing | Adding dedicated workspace views inside existing route via `?view=`. |
| Automated E2E / Playwright / AI evaluation suite | Skipped by user request | User explicitly requested to handle testing themselves. |
| Phase 5+ (MCP, Jira, Slack, Org/Team/Roles) | Excluded | Strictly out of scope per rules. |
