import * as path from "node:path";
import * as vscode from "vscode";
import type { ActivityResponse, AetherUser, MatchableProject } from "./api";
import type { GitContext } from "./git";

export type SidebarState = {
  user: AetherUser | null;
  project: MatchableProject | null;
  git: GitContext | null;
  tracking: boolean;
  repoMismatch: boolean;
  queuedCount: number;
  lastSyncAt: string;
  privacyMode: string;
  activity: ActivityResponse | null;
  lastError: string;
};

class AetherItem extends vscode.TreeItem {
  constructor(
    label: string,
    description: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly children: AetherItem[] = [],
    icon?: string,
    command?: vscode.Command
  ) {
    super(label, collapsibleState);
    this.description = description;
    if (icon) this.iconPath = new vscode.ThemeIcon(icon);
    if (command) this.command = command;
  }
}

export class AetherTreeProvider implements vscode.TreeDataProvider<AetherItem> {
  private readonly emitter = new vscode.EventEmitter<AetherItem | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private state: SidebarState = {
    user: null,
    project: null,
    git: null,
    tracking: false,
    repoMismatch: false,
    queuedCount: 0,
    lastSyncAt: "",
    privacyMode: "Metadata-only",
    activity: null,
    lastError: ""
  };

  update(next: Partial<SidebarState>) {
    this.state = { ...this.state, ...next };
    this.emitter.fire(undefined);
  }

  getTreeItem(element: AetherItem): vscode.TreeItem {
    return element;
  }

  getChildren(element?: AetherItem): AetherItem[] {
    if (element) return element.children;

    const { user, project, git, tracking, repoMismatch, queuedCount, lastSyncAt, privacyMode, activity, lastError } = this.state;
    const roots: AetherItem[] = [];

    if (!user) {
      roots.push(new AetherItem(
        "Sign in to Aether",
        "Click to connect your account",
        vscode.TreeItemCollapsibleState.None,
        [],
        "sign-in",
        { command: "aether.signIn", title: "Sign In" }
      ));
      return roots;
    }

    roots.push(new AetherItem(
      `Account: ${user.name}`,
      user.email,
      vscode.TreeItemCollapsibleState.None,
      [],
      "account",
      { command: "aether.signOut", title: "Sign Out" }
    ));

    if (!project) {
      roots.push(new AetherItem(
        "Select Aether project",
        git?.repoFullName ? `Detected ${git.repoFullName}` : "No repo matched yet",
        vscode.TreeItemCollapsibleState.None,
        [],
        "repo",
        { command: "aether.selectProject", title: "Select Project" }
      ));
    } else {
      roots.push(new AetherItem(
        `Project: ${project.name}`,
        `${git?.repoFullName || project.repository || "Local"} · ${git?.branch || project.branch || ""}`,
        vscode.TreeItemCollapsibleState.None,
        [],
        "folder-active",
        { command: "aether.selectProject", title: "Change Project" }
      ));
    }

    if (repoMismatch && project) {
      roots.push(new AetherItem(
        "Wrong folder open!",
        `Expected ${project.repository} · Opened ${git?.repoFullName}`,
        vscode.TreeItemCollapsibleState.None,
        [],
        "warning",
        { command: "aether.selectProject", title: "Switch Project" }
      ));
    }

    roots.push(new AetherItem(
      repoMismatch ? "Tracking: PAUSED (repo mismatch)" : tracking ? "Tracking: ON" : "Tracking: PAUSED",
      repoMismatch ? "Open matching repo folder" : queuedCount ? `${queuedCount} queued` : "Click to toggle",
      vscode.TreeItemCollapsibleState.None,
      [],
      repoMismatch ? "warning" : tracking ? "pulse" : "debug-pause",
      { command: "aether.toggleTracking", title: "Toggle Tracking" }
    ));

    roots.push(new AetherItem(
      `Privacy: ${privacyMode}`,
      lastSyncAt ? `Last sync ${new Date(lastSyncAt).toLocaleTimeString()}` : "Not synced yet",
      vscode.TreeItemCollapsibleState.None,
      [],
      "shield"
    ));

    if (lastError) {
      roots.push(new AetherItem("Status note", lastError, vscode.TreeItemCollapsibleState.None, [], "warning"));
    }

    const impacted = activity?.impactedRequirements || [];
    if (impacted.length > 0) {
      roots.push(new AetherItem(
        "Impacted Requirements",
        `${impacted.length} touched`,
        vscode.TreeItemCollapsibleState.Expanded,
        impacted.slice(0, 10).map((req) => new AetherItem(
          req.requirementName,
          `${req.eventCount} edit(s) · ${req.description.slice(0, 50)}`,
          vscode.TreeItemCollapsibleState.None,
          [],
          req.matchSource === "trace_accepted" ? "pass" : "lightbulb"
        )),
        "checklist"
      ));
    }

    const events = activity?.events || [];
    const rootFolder = git?.root || vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "";
    if (events.length > 0) {
      roots.push(new AetherItem(
        "Recent Tracked Changes",
        `${events.length} shown`,
        vscode.TreeItemCollapsibleState.Expanded,
        events.slice(0, 12).map((event) => {
          const reqTags = event.relatedRequirements.map((r) => r.requirementName).join(", ");
          const fullUri = rootFolder ? vscode.Uri.file(path.join(rootFolder, event.filePath)) : undefined;
          return new AetherItem(
            `${event.eventType.toUpperCase()} · ${path.basename(event.filePath)}`,
            reqTags ? `→ ${reqTags}` : event.filePath,
            vscode.TreeItemCollapsibleState.None,
            [],
            event.eventType === "deleted" ? "trash" : event.eventType === "created" ? "diff-added" : "diff-modified",
            fullUri && event.eventType !== "deleted"
              ? { command: "vscode.open", title: "Open File", arguments: [fullUri] }
              : undefined
          );
        }),
        "history"
      ));
    }

    return roots;
  }
}
