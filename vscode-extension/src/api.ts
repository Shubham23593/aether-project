export type AetherUser = { id: string; name: string; email: string };

export type MatchableProject = {
  projectId: string;
  name: string;
  description: string;
  status: string;
  repository: string | null;
  branch: string | null;
  matched: boolean;
};

export type ActivityEventPayload = {
  eventId?: string;
  eventType: "created" | "modified" | "deleted" | "renamed" | "branch_changed";
  filePath: string;
  previousPath?: string;
  language?: string;
  addedLines?: number;
  removedLines?: number;
  hunks?: string;
  changedSymbols?: string[];
  occurredAt: string;
};

export type MappedRequirement = {
  requirementId: string;
  requirementName: string;
  description: string;
  matchSource: "trace_accepted" | "trace_pending" | "keyword";
  confidence: number;
  evidence: string[];
};

export type ActivityResponse = {
  sessions: Array<{
    id: string;
    userName: string;
    repoFullName: string;
    branch: string;
    status: "active" | "stale" | "disconnected";
    lastHeartbeatAt: string;
  }>;
  events: Array<{
    id: string;
    eventType: "created" | "modified" | "deleted" | "renamed";
    filePath: string;
    previousPath: string;
    diffSummary: { addedLines: number; removedLines: number; hunks: string };
    changedSymbols: string[];
    relatedRequirements: MappedRequirement[];
    occurredAt: string;
  }>;
  summary: {
    totalEvents: number;
    activeSessions: number;
    filesTouched: number;
    impactedRequirementsCount: number;
  };
  impactedRequirements: Array<{
    requirementId: string;
    requirementName: string;
    description: string;
    eventCount: number;
    files: string[];
    matchSource: string;
  }>;
};

export class AetherClient {
  constructor(private readonly getApiUrl: () => string, private readonly getToken: () => Promise<string | undefined>) {}

  private async request<T>(path: string, init: RequestInit = {}, auth = true): Promise<T> {
    const base = this.getApiUrl().replace(/\/$/, "");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...((init.headers as Record<string, string>) || {})
    };
    if (auth) {
      const token = await this.getToken();
      if (!token) throw new Error("Sign in to Aether first.");
      headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers,
      signal: AbortSignal.timeout(10000)
    });
    const body = (await response.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: T };
    if (!response.ok) {
      throw new Error(body.message || `Request failed (${response.status})`);
    }
    return body.data as T;
  }

  login(email: string, password: string) {
    return this.request<{ user: AetherUser; token: string }>(
      "/auth/login",
      { method: "POST", body: JSON.stringify({ email, password }) },
      false
    );
  }

  async exchangePairingCode(code: string, targetApiUrl?: string) {
    const base = (targetApiUrl || this.getApiUrl()).replace(/\/$/, "");
    const response = await fetch(`${base}/activity/pair/exchange`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
      signal: AbortSignal.timeout(10000)
    });
    const body = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      message?: string;
      data?: { token: string; user: AetherUser; project: MatchableProject };
    };
    if (!response.ok || !body.data) {
      throw new Error(body.message || `Pairing failed (${response.status})`);
    }
    return body.data;
  }

  getMe() {
    return this.request<AetherUser>("/auth/me");
  }

  refreshToken() {
    return this.request<{ user: AetherUser; token: string }>("/auth/refresh", { method: "POST" });
  }

  matchWorkspaces(repoFullName: string) {
    const query = repoFullName ? `?repo=${encodeURIComponent(repoFullName)}` : "";
    return this.request<MatchableProject[]>(`/activity/workspaces${query}`);
  }

  heartbeat(projectId: string, payload: {
    sessionKey: string;
    repoFullName: string;
    branch: string;
    editorVersion: string;
    extensionVersion: string;
  }) {
    return this.request(`/activity/${projectId}/session`, { method: "POST", body: JSON.stringify(payload) });
  }

  disconnect(projectId: string, sessionKey: string) {
    return this.request(`/activity/${projectId}/session/disconnect`, {
      method: "POST",
      body: JSON.stringify({ sessionKey })
    });
  }

  sendEvents(projectId: string, payload: {
    sessionKey: string;
    repoFullName: string;
    branch: string;
    events: ActivityEventPayload[];
  }) {
    return this.request<{
      recorded: number;
      ignored: number;
      events: Array<{ id: string; eventType: string; filePath: string; relatedRequirements: MappedRequirement[] }>;
    }>(`/activity/${projectId}/events`, { method: "POST", body: JSON.stringify(payload) });
  }

  getActivity(projectId: string) {
    return this.request<ActivityResponse>(`/activity/${projectId}?limit=20`);
  }
}
