"use client";

import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import WorkspaceShell, { WORKSPACE_VIEWS } from "../../../components/WorkspaceShell";
import ProjectOverview from "../../../components/ProjectOverview";
import DocumentWorkspace from "../../../components/DocumentWorkspace";
import RequirementsTable from "../../../components/RequirementsTable";
import DevelopmentActivity from "../../../components/DevelopmentActivity";
import IntegrationWorkspace from "../../../components/IntegrationWorkspace";
import ProjectSettings from "../../../components/ProjectSettings";
import { ErrorState, LoadingSkeleton } from "../../../components/StateViews";
import { apiRequest, clearToken, getToken } from "../../../lib/api";

const IntentGraphWorkspace = dynamic(() => import("../../../components/IntentGraphWorkspace"), {
  ssr: false,
  loading: () => <LoadingSkeleton rows={4} height={80} />
});
const CodebaseWorkspace = dynamic(() => import("../../../components/CodebaseWorkspace"), {
  ssr: false,
  loading: () => <LoadingSkeleton rows={4} height={80} />
});

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";
const VALID_VIEWS = new Set(WORKSPACE_VIEWS.map((v) => v.id));

export default function ProjectWorkspacePage() {
  const { projectId } = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedView = searchParams.get("view") || "overview";
  const activeView = VALID_VIEWS.has(requestedView) ? requestedView : "overview";

  const [user, setUser] = useState(null);
  const [projects, setProjects] = useState([]);
  const [project, setProject] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [activeJobsCount, setActiveJobsCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [viewExtras, setViewExtras] = useState({});

  const loadShell = useCallback(async () => {
    try {
      const [meRes, projRes, listRes, notifRes, jobsRes] = await Promise.all([
        apiRequest("/auth/me"),
        apiRequest(`/projects/${projectId}`),
        apiRequest("/projects"),
        apiRequest(`/projects/${projectId}/notifications`).catch(() => ({ data: [] })),
        apiRequest(`/projects/${projectId}/jobs?limit=10`).catch(() => ({ data: { jobs: [] } }))
      ]);
      setUser(meRes.data);
      setProject(projRes.data);
      setProjects(listRes.data || []);
      setNotifications(notifRes.data || []);
      const running = (jobsRes.data?.jobs || []).filter((j) => j.status === "queued" || j.status === "running").length;
      setActiveJobsCount(running);
      setError("");
    } catch (err) {
      if (/token|authentication/i.test(err.message)) {
        clearToken();
        router.replace("/login");
      } else {
        setError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId, router]);

  useEffect(() => {
    if (!getToken()) { router.replace("/login"); return; }
    const frame = window.requestAnimationFrame(() => { void loadShell(); });
    return () => window.cancelAnimationFrame(frame);
  }, [loadShell, router]);

  // Real-time SSE updates (with graceful fallback to manual refresh/polling inside active views).
  useEffect(() => {
    const token = getToken();
    if (!token || !projectId) return;
    let source;
    try {
      source = new EventSource(`${API_URL}/projects/${projectId}/events?token=${encodeURIComponent(token)}`);
      const trigger = () => {
        setRefreshSignal((n) => n + 1);
        void apiRequest(`/projects/${projectId}/notifications`).then((r) => setNotifications(r.data || [])).catch(() => undefined);
        void apiRequest(`/projects/${projectId}/jobs?limit=10`).then((r) => {
          setActiveJobsCount((r.data?.jobs || []).filter((j) => j.status === "queued" || j.status === "running").length);
        }).catch(() => undefined);
      };
      source.addEventListener("job_updated", trigger);
      source.addEventListener("graph_sync_updated", trigger);
      source.addEventListener("activity_updated", trigger);
      source.addEventListener("mcp_updated", trigger);
    } catch { /* fallback polling stays active inside panels */ }
    return () => { source?.close(); };
  }, [projectId]);

  const navigateView = useCallback((rawView, extras = {}) => {
    const [baseView, ...pairs] = String(rawView || "overview").split("&");
    const safe = VALID_VIEWS.has(baseView) ? baseView : "overview";
    const params = new URLSearchParams({ view: safe });
    for (const pair of pairs) {
      const idx = pair.indexOf("=");
      if (idx > 0) params.set(pair.slice(0, idx), decodeURIComponent(pair.slice(idx + 1)));
    }
    if (extras.tab) params.set("tab", String(extras.tab));
    if (extras.mcpTab) params.set("mcpTab", String(extras.mcpTab));
    if (extras.mcpTask) params.set("mcpTask", String(extras.mcpTask));
    if (extras.pairCode) params.set("pairCode", String(extras.pairCode));
    setViewExtras(extras);
    router.push(`/projects/${projectId}?${params.toString()}`);
  }, [projectId, router]);

  async function logout() {
    try { await apiRequest("/auth/logout", { method: "POST" }); }
    finally { clearToken(); router.replace("/login"); }
  }

  if (loading) {
    return (
      <main className="page-center">
        <div style={{ width: "min(680px, 90vw)" }}><LoadingSkeleton rows={5} height={60} /></div>
      </main>
    );
  }

  if (error || !project) {
    return (
      <main className="page-center">
        <div style={{ width: "min(560px, 90vw)" }}>
          <ErrorState title="Could not open project" message={error} onRetry={loadShell} />
        </div>
      </main>
    );
  }

  return (
    <WorkspaceShell
      projectId={String(projectId)}
      projectName={project.name}
      projects={projects}
      user={user}
      activeView={activeView}
      notifications={notifications}
      activeJobsCount={activeJobsCount}
      onSelectView={navigateView}
      onSwitchProject={(nextId) => router.push(`/projects/${nextId}?view=overview`)}
      onLogout={logout}
    >
      {activeView === "overview" && (
        <ProjectOverview projectId={String(projectId)} onNavigate={navigateView} refreshSignal={refreshSignal} />
      )}
      {activeView === "documents" && (
        <DocumentWorkspace projectId={String(projectId)} onDataChange={loadShell} />
      )}
      {activeView === "requirements" && (
        <RequirementsTable
          projectId={String(projectId)}
          initialSearch={viewExtras.search || ""}
          initialSelectedId={viewExtras.reqId || ""}
          onDataChange={loadShell}
        />
      )}
      {activeView === "intent-graph" && (
        <IntentGraphWorkspace
          projectId={String(projectId)}
          onOpenRequirement={(reqId) => navigateView("requirements", { reqId })}
        />
      )}
      {activeView === "codebase" && (
        <CodebaseWorkspace
          projectId={String(projectId)}
          initialTab={viewExtras.tab || "overview"}
          initialSearch={viewExtras.search || ""}
          onOpenIntegrations={() => navigateView("integrations")}
        />
      )}
      {activeView === "activity" && (
        <DevelopmentActivity
          projectId={String(projectId)}
          refreshSignal={refreshSignal}
          onOpenRequirements={(reqId) => navigateView("requirements", { reqId })}
        />
      )}
      {activeView === "integrations" && (
        <IntegrationWorkspace
          projectId={String(projectId)}
          userId={user?.id || ""}
          onNavigate={navigateView}
          initialMcpTab={searchParams.get("mcpTab") || viewExtras.mcpTab || "connections"}
          initialMcpTask={searchParams.get("mcpTask") || viewExtras.mcpTask || ""}
          initialPairCode={searchParams.get("pairCode") || viewExtras.pairCode || ""}
          refreshSignal={refreshSignal}
          onSelectMcpTask={(taskId) => {
            const params = new URLSearchParams(searchParams.toString());
            params.set("view", "integrations");
            params.set("tab", "agents");
            params.set("mcpTab", "tasks");
            params.set("mcpTask", taskId);
            router.replace(`/projects/${projectId}?${params.toString()}`);
          }}
        />
      )}
      {activeView === "settings" && (
        <ProjectSettings
          projectId={String(projectId)}
          project={project}
          onProjectUpdated={(updated) => setProject(updated)}
        />
      )}
    </WorkspaceShell>
  );
}
