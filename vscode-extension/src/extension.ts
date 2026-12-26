import { randomUUID } from "node:crypto";
import * as path from "node:path";
import * as vscode from "vscode";
import { AetherClient, type ActivityEventPayload, type AetherUser, type MatchableProject } from "./api";
import { extractChangedSymbols, isIgnoredPath, normalizeRelativePath } from "./filters";
import { detectGitContext, readFileDiffSummary, type GitContext } from "./git";
import { AetherTreeProvider } from "./sidebar";

const TOKEN_SECRET_KEY = "aether.jwtToken";
const PROJECT_STATE_KEY = "aether.selectedProjectId";

let activeClient: AetherClient | null = null;
let currentProject: MatchableProject | null = null;
let currentUser: AetherUser | null = null;
let currentGit: GitContext | null = null;
let trackingEnabled = true;
let sessionKey = randomUUID();
let debounceTimer: NodeJS.Timeout | undefined;
let heartbeatTimer: NodeJS.Timeout | undefined;
const pendingQueue = new Map<string, ActivityEventPayload>();

let lastMismatchKey = "";

function isRepoMismatch(): boolean {
  const expected = (currentProject?.repository || "").trim().toLowerCase();
  const actual = (currentGit?.repoFullName || "").trim().toLowerCase();
  return Boolean(expected && actual && expected !== actual);
}

export async function activate(context: vscode.ExtensionContext) {
  const config = () => vscode.workspace.getConfiguration("aether");
  const apiUrl = () => String(config().get("apiUrl") || "http://localhost:5000/api");
  const frontendUrl = () => String(config().get("frontendUrl") || "http://localhost:3000").replace(/\/$/, "");
  trackingEnabled = Boolean(config().get("autoTrack") ?? true);

  const client = new AetherClient(apiUrl, async () => await context.secrets.get(TOKEN_SECRET_KEY));
  activeClient = client;

  const tree = new AetherTreeProvider();
  const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "aether.openDashboard";
  statusBar.show();

  context.subscriptions.push(
    statusBar,
    vscode.window.registerTreeDataProvider("aetherActivityView", tree)
  );

  function notifyMismatchIfNeeded() {
    if (!isRepoMismatch() || !currentProject || !currentGit) {
      lastMismatchKey = "";
      return;
    }
    const key = `${currentProject.projectId}:${currentGit.repoFullName.toLowerCase()}`;
    if (lastMismatchKey === key) return;
    lastMismatchKey = key;
    void vscode.window.showWarningMessage(
      `Aether: Wrong folder open! Project "${currentProject.name}" expects "${currentProject.repository}", but you opened "${currentGit.repoFullName}". Tracking is paused so wrong files are not logged.`,
      "Switch project"
    ).then((choice) => {
      if (choice === "Switch project") void selectProjectInteractive();
    });
  }

  function renderStatus() {
    const mismatch = isRepoMismatch();
    if (!currentUser) {
      statusBar.text = "$(sign-in) Aether: Sign in";
      statusBar.command = "aether.signIn";
      statusBar.tooltip = "Click to sign in to Aether";
      statusBar.backgroundColor = undefined;
    } else if (!currentProject) {
      statusBar.text = "$(repo) Aether: Select project";
      statusBar.command = "aether.selectProject";
      statusBar.tooltip = "Click to link this workspace to an Aether project";
      statusBar.backgroundColor = undefined;
    } else if (mismatch) {
      statusBar.text = `$(warning) Aether: Wrong folder`;
      statusBar.command = "aether.selectProject";
      statusBar.tooltip = `Project "${currentProject.name}" expects ${currentProject.repository}, but opened ${currentGit?.repoFullName}. Tracking paused.`;
      statusBar.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    } else if (trackingEnabled) {
      statusBar.text = `$(pulse) Aether: ${currentProject.name}`;
      statusBar.command = "aether.openDashboard";
      statusBar.tooltip = `Tracking live edits for ${currentProject.name}. Click to open web dashboard.`;
      statusBar.backgroundColor = undefined;
    } else {
      statusBar.text = `$(debug-pause) Aether: Paused (${currentProject.name})`;
      statusBar.command = "aether.toggleTracking";
      statusBar.tooltip = "Tracking is paused. Click to resume.";
      statusBar.backgroundColor = undefined;
    }
    tree.update({
      user: currentUser,
      project: currentProject,
      git: currentGit,
      tracking: trackingEnabled,
      repoMismatch: mismatch,
      queuedCount: pendingQueue.size
    });
  }

  async function refreshActivity() {
    if (!currentUser || !currentProject) return;
    try {
      const activity = await client.getActivity(currentProject.projectId);
      tree.update({ activity, lastError: "" });
    } catch (error) {
      tree.update({ lastError: error instanceof Error ? error.message : "Could not load activity" });
    }
  }

  async function sendHeartbeat() {
    if (!currentUser || !currentProject) return;
    try {
      await client.heartbeat(currentProject.projectId, {
        sessionKey,
        repoFullName: currentGit?.repoFullName || currentProject.repository || "",
        branch: currentGit?.branch || currentProject.branch || "",
        editorVersion: vscode.version,
        extensionVersion: "0.1.0"
      });
    } catch {
      // Transient backend outage will retry on next heartbeat.
    }
  }

  async function flushQueue() {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    if (!pendingQueue.size || !currentUser || !currentProject) return;
    const events = [...pendingQueue.values()].slice(0, 25);
    for (const event of events) pendingQueue.delete(event.filePath);
    renderStatus();

    try {
      const result = await client.sendEvents(currentProject.projectId, {
        sessionKey,
        repoFullName: currentGit?.repoFullName || currentProject.repository || "",
        branch: currentGit?.branch || currentProject.branch || "",
        events
      });
      const mapped = result.events
        .flatMap((evt) => evt.relatedRequirements.map((req) => `${path.basename(evt.filePath)} → ${req.requirementName}`));
      if (mapped.length > 0) {
        vscode.window.setStatusBarMessage(`Aether mapped: ${mapped.slice(0, 3).join(" | ")}`, 6000);
      }
      tree.update({ lastError: "" });
      await refreshActivity();
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Upload failed";
      tree.update({ lastError: `Sync failed: ${msg}` });
      for (const event of events) pendingQueue.set(event.filePath, event);
    } finally {
      renderStatus();
    }
  }

  function enqueue(event: ActivityEventPayload) {
    if (!trackingEnabled || !currentUser || !currentProject) return;
    if (isRepoMismatch()) {
      notifyMismatchIfNeeded();
      return;
    }
    if (!event.filePath || isIgnoredPath(event.filePath)) return;
    pendingQueue.set(event.filePath, event);
    renderStatus();
    const delay = Math.min(15000, Math.max(300, Number(config().get("debounceMs") || 1500)));
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => { void flushQueue(); }, delay);
  }

  function toRelativePath(uri: vscode.Uri): string | null {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    const root = currentGit?.root || folder?.uri.fsPath;
    if (!root) return null;
    const rel = path.relative(root, uri.fsPath);
    const normalized = normalizeRelativePath(rel);
    if (!normalized || isIgnoredPath(normalized)) return null;
    return normalized;
  }

  async function identifyWorkspaceAndProject(autoPickSaved = true) {
    const firstFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    if (firstFolder) {
      currentGit = await detectGitContext(firstFolder);
    }
    if (!currentUser) {
      renderStatus();
      return;
    }

    const projects = await client.matchWorkspaces(currentGit?.repoFullName || "");
    const savedId = context.workspaceState.get<string>(PROJECT_STATE_KEY);
    if (autoPickSaved && savedId) {
      const saved = projects.find((item) => item.projectId === savedId);
      if (saved) {
        currentProject = saved;
        await sendHeartbeat();
        await refreshActivity();
        renderStatus();
        return;
      }
    }

    const exactMatch = projects.find((item) => item.matched);
    if (exactMatch) {
      currentProject = exactMatch;
      await context.workspaceState.update(PROJECT_STATE_KEY, exactMatch.projectId);
      vscode.window.showInformationMessage(`Aether auto-linked to project "${exactMatch.name}" (${currentGit?.repoFullName}).`);
      await sendHeartbeat();
      await refreshActivity();
    }
    renderStatus();
  }

  async function selectProjectInteractive() {
    if (!currentUser) {
      vscode.window.showWarningMessage("Sign in to Aether first.");
      return;
    }
    const projects = await client.matchWorkspaces(currentGit?.repoFullName || "");
    if (!projects.length) {
      vscode.window.showInformationMessage("No Aether projects found. Create one in the web dashboard first.");
      return;
    }
    const picked = await vscode.window.showQuickPick(
      projects.map((project) => ({
        label: project.matched ? `$(check) ${project.name} (Repo match)` : project.name,
        description: project.repository || "No GitHub repo linked",
        detail: project.description || project.status,
        project
      })),
      { placeHolder: "Select the Aether project matching this VS Code workspace" }
    );
    if (!picked) return;
    currentProject = picked.project;
    await context.workspaceState.update(PROJECT_STATE_KEY, currentProject.projectId);
    await sendHeartbeat();
    await refreshActivity();
    renderStatus();
    vscode.window.showInformationMessage(`Aether is now tracking edits for "${currentProject.name}".`);
  }

  context.subscriptions.push(
    vscode.commands.registerCommand("aether.signIn", async () => {
      const email = await vscode.window.showInputBox({ prompt: "Enter your Aether email", placeHolder: "you@example.com", ignoreFocusOut: true });
      if (!email) return;
      const password = await vscode.window.showInputBox({ prompt: "Enter your Aether password", password: true, ignoreFocusOut: true });
      if (!password) return;
      try {
        const result = await client.login(email.trim(), password);
        await context.secrets.store(TOKEN_SECRET_KEY, result.token);
        currentUser = result.user;
        await identifyWorkspaceAndProject(true);
        if (!currentProject) await selectProjectInteractive();
        vscode.window.showInformationMessage(`Signed in to Aether as ${result.user.name}.`);
      } catch (error) {
        vscode.window.showErrorMessage(`Aether sign-in failed: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    }),
    vscode.commands.registerCommand("aether.signOut", async () => {
      if (currentProject && currentUser) {
        await client.disconnect(currentProject.projectId, sessionKey).catch(() => undefined);
      }
      await context.secrets.delete(TOKEN_SECRET_KEY);
      currentUser = null;
      currentProject = null;
      pendingQueue.clear();
      tree.update({ activity: null, lastError: "" });
      renderStatus();
      vscode.window.showInformationMessage("Signed out of Aether.");
    }),
    vscode.commands.registerCommand("aether.selectProject", () => selectProjectInteractive()),
    vscode.commands.registerCommand("aether.toggleTracking", () => {
      trackingEnabled = !trackingEnabled;
      renderStatus();
      vscode.window.setStatusBarMessage(trackingEnabled ? "Aether tracking resumed" : "Aether tracking paused", 3000);
    }),
    vscode.commands.registerCommand("aether.syncNow", async () => {
      await flushQueue();
      await refreshActivity();
    }),
    vscode.commands.registerCommand("aether.refreshView", async () => {
      await sendHeartbeat();
      await refreshActivity();
    }),
    vscode.commands.registerCommand("aether.openDashboard", () => {
      const target = currentProject ? `${frontendUrl()}/projects/${currentProject.projectId}#activity` : `${frontendUrl()}/dashboard`;
      void vscode.env.openExternal(vscode.Uri.parse(target));
    })
  );

  // One-click pairing handler triggered by the "Connect in VS Code" button on the Aether website.
  context.subscriptions.push(
    vscode.window.registerUriHandler({
      async handleUri(uri) {
        if (uri.path !== "/connect") return;
        const params = new URLSearchParams(uri.query);
        const code = params.get("code") || "";
        const requestedApi = params.get("apiUrl") || "";
        const requestedFrontend = params.get("frontendUrl") || "";
        if (!code) {
          vscode.window.showErrorMessage("Aether pairing link is missing its code. Click 'Connect in VS Code' again.");
          return;
        }

        let targetApi = apiUrl();
        if (requestedApi) {
          try {
            const parsed = new URL(requestedApi);
            const isLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
            if ((parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocal)) && parsed.pathname.endsWith("/api")) {
              const currentParsed = new URL(apiUrl());
              if (parsed.origin !== currentParsed.origin) {
                const choice = await vscode.window.showWarningMessage(
                  `Connect Aether extension to ${parsed.origin}?`,
                  { modal: true },
                  "Allow"
                );
                if (choice !== "Allow") return;
              }
              targetApi = parsed.toString().replace(/\/$/, "");
              await config().update("apiUrl", targetApi, vscode.ConfigurationTarget.Global);
            }
          } catch {
            vscode.window.showErrorMessage("Invalid API URL in Aether pairing link.");
            return;
          }
        }

        if (requestedFrontend) {
          try {
            const parsedFe = new URL(requestedFrontend);
            const isLocalFe = parsedFe.hostname === "localhost" || parsedFe.hostname === "127.0.0.1";
            if (parsedFe.protocol === "https:" || (parsedFe.protocol === "http:" && isLocalFe)) {
              await config().update("frontendUrl", parsedFe.origin, vscode.ConfigurationTarget.Global);
            }
          } catch {
            // Ignore malformed optional frontend URL.
          }
        }

        try {
          const result = await client.exchangePairingCode(code, targetApi);
          await context.secrets.store(TOKEN_SECRET_KEY, result.token);
          currentUser = result.user;
          currentProject = result.project;
          trackingEnabled = true;
          await context.workspaceState.update(PROJECT_STATE_KEY, currentProject.projectId);
          const firstFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
          if (firstFolder) currentGit = await detectGitContext(firstFolder);
          await sendHeartbeat();
          await refreshActivity();
          renderStatus();
          if (isRepoMismatch()) {
            notifyMismatchIfNeeded();
          } else {
            vscode.window.showInformationMessage(
              `Aether connected to "${currentProject.name}" as ${result.user.name}! Save any code file to see live updates on the dashboard.`
            );
          }
        } catch (error) {
          vscode.window.showErrorMessage(
            `Aether auto-connect failed: ${error instanceof Error ? error.message : "Unknown error"}`
          );
        }
      }
    })
  );

  // Track file saves (with git diff summary)
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument(async (doc) => {
      if (doc.uri.scheme !== "file") return;
      const filePath = toRelativePath(doc.uri);
      if (!filePath) return;
      const diff = currentGit?.root ? await readFileDiffSummary(currentGit.root, filePath) : { addedLines: 0, removedLines: 0, hunks: "" };
      enqueue({
        eventType: "modified",
        filePath,
        language: doc.languageId,
        addedLines: diff.addedLines,
        removedLines: diff.removedLines,
        hunks: diff.hunks,
        changedSymbols: extractChangedSymbols(diff.hunks),
        occurredAt: new Date().toISOString()
      });
    })
  );

  // Track file creates, deletes, and renames
  const watcher = vscode.workspace.createFileSystemWatcher("**/*");
  watcher.onDidCreate((uri) => {
    const filePath = toRelativePath(uri);
    if (!filePath) return;
    enqueue({ eventType: "created", filePath, occurredAt: new Date().toISOString() });
  });
  watcher.onDidDelete((uri) => {
    const filePath = toRelativePath(uri);
    if (!filePath) return;
    enqueue({ eventType: "deleted", filePath, occurredAt: new Date().toISOString() });
  });
  context.subscriptions.push(watcher);

  context.subscriptions.push(
    vscode.workspace.onDidRenameFiles((event) => {
      for (const item of event.files) {
        const nextPath = toRelativePath(item.newUri);
        const prevPath = toRelativePath(item.oldUri) || "";
        if (!nextPath) continue;
        enqueue({
          eventType: "renamed",
          filePath: nextPath,
          previousPath: prevPath,
          occurredAt: new Date().toISOString()
        });
      }
    })
  );

  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(async () => {
      const firstFolder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      currentGit = firstFolder ? await detectGitContext(firstFolder) : null;
      lastMismatchKey = "";
      await sendHeartbeat();
      renderStatus();
      notifyMismatchIfNeeded();
    })
  );

  // Restore existing session silently if token is valid
  try {
    const token = await context.secrets.get(TOKEN_SECRET_KEY);
    if (token) {
      currentUser = await client.getMe();
      await identifyWorkspaceAndProject(true);
      notifyMismatchIfNeeded();
    }
  } catch {
    currentUser = null;
  }
  renderStatus();

  heartbeatTimer = setInterval(() => {
    void sendHeartbeat();
    void refreshActivity();
  }, 60000);
}

export async function deactivate() {
  if (debounceTimer) clearTimeout(debounceTimer);
  if (heartbeatTimer) clearInterval(heartbeatTimer);
  if (activeClient && currentUser && currentProject) {
    await activeClient.disconnect(currentProject.projectId, sessionKey).catch(() => undefined);
  }
}
