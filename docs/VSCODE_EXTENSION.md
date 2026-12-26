# Phase 4 — VS Code Extension & Live Development Activity

The Aether VS Code extension connects a developer's editor to the Aether backend so file creates, edits, deletes, renames, git diffs, and impacted approved requirements appear live inside the project dashboard.

## What is included

- **VS Code extension (`vscode-extension/`)**
  - Secure JWT login stored in VS Code `SecretStorage` (`context.secrets`).
  - Automatic Git repository & branch detection (`remote.origin.url` matched against Aether's `GitHubConnection`).
  - Live tracking for **created**, **modified** (on save with `git diff` summary), **deleted**, and **renamed** files.
  - Strict filtering matching the backend: skips `.git`, `node_modules`, `.next`, `dist`, `.env*`, `secrets`, `*.pem`, `*.key`, lockfiles, and traversal paths.
  - Debounced batch upload, status bar indicator, 60-second heartbeat, graceful disconnect, and Activity Bar sidebar showing impacted requirements and recent changes (click any modified file to open it).
- **Backend API (`/api/activity`)**
  - `GET /api/activity/workspaces?repo=owner/repo` — matches the active VS Code repo to Aether projects.
  - `POST /api/activity/:projectId/session` & `/session/disconnect` — tracks active editor sessions.
  - `POST /api/activity/:projectId/events` — validates and stores change events, extracts changed symbols, and maps files to approved requirements (prioritizing verified Phase 3 `accepted` traces, then `pending_review` traces, then keyword overlap; skipping `rejected` traces).
  - `GET /api/activity/:projectId` — returns live sessions, recent events, summary counts, and impacted requirements.
- **Web Dashboard (`#activity` on `/projects/[projectId]`)**
  - Live auto-refreshing Phase 4 panel (every 10 seconds), active VS Code session badges, event type filters, impacted requirement chips, and expandable diff summaries.

## How to connect VS Code (1-click, no F5!)

1. **Install once** (already installed if run locally via setup):
   - Download `aether-vscode-0.1.0.vsix` from **Phase 4** in the web dashboard (or run `code --install-extension vscode-extension/aether-vscode-0.1.0.vsix`).
   - In VS Code, you can also go to **Extensions → `···` → Install from VSIX…**.
2. **Click `Connect in VS Code`** inside your Aether project's **PHASE 4 · Live Activity** section.
   - The backend creates a single-use, 5-minute pairing code (`POST /api/activity/:projectId/pair`).
   - Your browser opens `vscode://aether-local.aether-vscode/connect?...`.
   - The extension exchanges the code (`POST /api/activity/pair/exchange`), saves the JWT securely in `SecretStorage`, selects your project, and starts tracking automatically!
3. Open your project folder (e.g., `ShopWise_7883`), edit any code file, and press **Ctrl + S** — diffs and mapped requirements (`REQ-xxx`) appear live in both VS Code and the dashboard!

*(Developer fallback: open `vscode-extension/`, press **F5**, or use **Aether: Sign In** from the Command Palette.)*

## Extension settings

- `aether.apiUrl` (default: `http://localhost:5000/api`)
- `aether.frontendUrl` (default: `http://localhost:3000`)
- `aether.autoTrack` (default: `true`)
- `aether.debounceMs` (default: `1500`)
