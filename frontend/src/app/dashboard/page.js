"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "../../components/Icon";
import NotificationBell from "../../components/NotificationBell";
import { useTheme } from "../../components/ThemeProvider";
import { useToast } from "../../components/ToastProvider";
import { EmptyState, LoadingSkeleton } from "../../components/StateViews";
import { apiRequest, clearToken, getToken } from "../../lib/api";

function getInitials(name = "A") {
  return name.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join("") || "A";
}

export default function DashboardPage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const toast = useToast();
  const [user, setUser] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sortBy, setSortBy] = useState("updated");
  const [layout, setLayout] = useState("grid");

  const load = useCallback(async () => {
    try {
      const [u, p] = await Promise.all([apiRequest("/auth/me"), apiRequest("/projects")]);
      setUser(u.data);
      setItems(p.data || []);
    } catch {
      clearToken();
      router.replace("/login");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (!getToken()) { router.replace("/login"); return; }
    const frame = window.requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.has("github")) {
        toast.warning("GitHub connection", "Open your project's Integrations view to complete GitHub setup.");
        params.delete("github");
        window.history.replaceState(null, "", window.location.pathname);
      }
      void load();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [load, router, toast]);

  async function logout() {
    try { await apiRequest("/auth/logout", { method: "POST" }); }
    finally { clearToken(); router.replace("/login"); }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter(({ project }) => {
        if (statusFilter !== "all" && project.status !== statusFilter) return false;
        if (!q) return true;
        return `${project.name} ${project.description || ""}`.toLowerCase().includes(q);
      })
      .sort((a, b) => {
        if (sortBy === "name") return a.project.name.localeCompare(b.project.name);
        return new Date(b.project.updatedAt || b.project.createdAt || 0) - new Date(a.project.updatedAt || a.project.createdAt || 0);
      });
  }, [items, search, statusFilter, sortBy]);

  const notifications = useMemo(() => items
    .filter(({ project }) => project.status === "draft")
    .map(({ project }) => ({
      id: `draft-${project._id}`,
      tone: "warning",
      title: `Incomplete setup: ${project.name}`,
      body: "Resume onboarding to finish uploading documents.",
      href: `/projects/${project._id}/setup`,
      actionLabel: "Resume setup"
    })), [items]);

  if (loading) {
    return <main className="page-center"><div style={{ width: "min(680px, 90vw)" }}><LoadingSkeleton rows={4} height={64} /></div></main>;
  }

  const activeCount = items.filter(({ project }) => project.status === "active").length;
  const draftCount = items.filter(({ project }) => project.status === "draft").length;
  const totalDocs = items.reduce((sum, item) => sum + (item.stats?.documents || 0), 0);
  const totalReqs = items.reduce((sum, item) => sum + (item.stats?.requirements || 0), 0);

  return (
    <div className="dash-shell">
      <header className="ws-topbar dash-topbar">
        <div className="ws-topbar-left">
          <Link className="ws-brand" href="/dashboard">
            <span className="brand-mark"><Icon name="spark" size={16} /></span>
            <span>Aether</span>
          </Link>
        </div>
        <div className="ws-topbar-right">
          <NotificationBell notifications={notifications} storageKey="dashboard" />
          <button type="button" className="icon-btn ws-theme-btn" onClick={toggleTheme} aria-label="Toggle theme">
            <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
          </button>
          <span className="user-avatar" title={user?.name}>{getInitials(user?.name)}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={logout}><Icon name="logout" size={14} /> Log out</button>
          <Link className="btn btn-primary btn-sm" href="/projects/new"><Icon name="plus" size={14} /> New project</Link>
        </div>
      </header>

      <main className="dash-content">
        <div className="view-header">
          <div>
            <h1>Projects</h1>
            <p className="view-sub">Welcome back{user?.name ? `, ${user.name.split(" ")[0]}` : ""}. Open a workspace to manage requirements, codebase analysis, and live activity.</p>
          </div>
        </div>

        <div className="metrics-grid metrics-compact">
          <div className="metric-card"><span className="metric-label">Active Projects</span><strong>{activeCount}</strong></div>
          <div className="metric-card"><span className="metric-label">Draft Setups</span><strong>{draftCount}</strong></div>
          <div className="metric-card"><span className="metric-label">Total Documents</span><strong>{totalDocs}</strong></div>
          <div className="metric-card"><span className="metric-label">Total Requirements</span><strong>{totalReqs}</strong></div>
        </div>

        <div className="toolbar-row">
          <input className="input" placeholder="Search projects…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className="select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All statuses</option>
            <option value="active">Active</option>
            <option value="draft">Draft</option>
            <option value="archived">Archived</option>
          </select>
          <select className="select" value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="updated">Recently updated</option>
            <option value="name">Name (A–Z)</option>
          </select>
          <div className="layout-toggle">
            <button type="button" className={`icon-btn ${layout === "grid" ? "active" : ""}`} onClick={() => setLayout("grid")} aria-label="Grid view"><Icon name="grid" size={15} /></button>
            <button type="button" className={`icon-btn ${layout === "list" ? "active" : ""}`} onClick={() => setLayout("list")} aria-label="List view"><Icon name="list" size={15} /></button>
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState
            icon="folder"
            title={items.length === 0 ? "Create your first project" : "No projects match your filter"}
            description={items.length === 0 ? "Start by naming your project and uploading your specification documents." : "Clear your search or status filter."}
            action={items.length === 0 ? <Link className="btn btn-primary" href="/projects/new"><Icon name="plus" size={15} /> Create project</Link> : null}
          />
        ) : layout === "list" ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Project</th><th>Status</th><th>Docs</th><th>Requirements</th><th>Repository</th><th>Activity</th><th>Updated</th></tr></thead>
              <tbody>
                {filtered.map(({ project, stats }) => {
                  const href = project.status === "draft" ? `/projects/${project._id}/setup` : `/projects/${project._id}?view=overview`;
                  return (
                    <tr key={project._id} className="clickable-row" onClick={() => router.push(href)}>
                      <td><strong>{project.name}</strong><br /><small className="muted">{project.description || "—"}</small></td>
                      <td><span className={`badge badge-${project.status === "active" ? "success" : project.status === "draft" ? "warning" : "neutral"}`}>{project.status}</span></td>
                      <td>{stats?.documents ?? 0}</td>
                      <td>{stats?.requirements ?? 0}</td>
                      <td className="mono small-text">{stats?.repository || "Not linked"}</td>
                      <td>{stats?.activeSessions > 0 ? <span className="badge badge-success">Live ({stats.activeSessions})</span> : <span className="muted small-text">Idle</span>}</td>
                      <td className="muted small-text">{project.updatedAt ? new Date(project.updatedAt).toLocaleDateString() : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="proj-grid">
            {filtered.map(({ project, stats }) => {
              const href = project.status === "draft" ? `/projects/${project._id}/setup` : `/projects/${project._id}?view=overview`;
              return (
                <Link key={project._id} href={href} className="proj-card">
                  <div className="proj-card-head">
                    <span className="ws-proj-avatar">{getInitials(project.name)}</span>
                    <span className={`badge badge-${project.status === "active" ? "success" : project.status === "draft" ? "warning" : "neutral"}`}>{project.status}</span>
                  </div>
                  <h3>{project.name}</h3>
                  <p>{project.description || "Aether project workspace"}</p>
                  <div className="proj-meta-row">
                    <span>{stats?.documents ?? 0} docs</span>
                    <span>{stats?.requirements ?? 0} reqs</span>
                    <span>{stats?.repository ? stats.repository.split("/")[1] || stats.repository : "No repo"}</span>
                  </div>
                  <div className="proj-card-foot">
                    <small className="muted">Updated {project.updatedAt ? new Date(project.updatedAt).toLocaleDateString() : "Recently"}</small>
                    {stats?.activeSessions > 0 && <span className="badge badge-success">Editor live</span>}
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
