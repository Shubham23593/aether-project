"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "../../components/Icon";
import NotificationBell from "../../components/NotificationBell";
import { useToast } from "../../components/ToastProvider";
import { apiRequest, clearToken, getToken } from "../../lib/api";

function getInitials(name = "A") { return name.split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "A"; }

export default function DashboardPage() {
  const router = useRouter();
  const toast = useToast();
  const [user, setUser] = useState(null);
  const [projects, setProjects] = useState([]);
  const [tab, setTab] = useState("Overview");
  const [loading, setLoading] = useState(true);
  const [githubNotice, setGithubNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [u, p] = await Promise.all([apiRequest("/auth/me"), apiRequest("/projects")]);
      setUser(u.data); setProjects(p.data);
    } catch { clearToken(); router.replace("/login"); }
    finally { setLoading(false); }
  }, [router]);

  useEffect(() => {
    if (!getToken()) { router.replace("/login"); return; }
    const frame = window.requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.has("github")) {
        const msg = params.get("github") === "expired"
          ? "GitHub session expired. Open your project and connect again."
          : "GitHub connection could not be completed. Open your project and try again.";
        setGithubNotice(msg);
        toast.warning("GitHub connection", msg);
        params.delete("github");
        window.history.replaceState(null, "", window.location.pathname + (params.size ? "?" + params : ""));
      }
      void load();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [load, router, toast]);

  async function logout() { try { await apiRequest("/auth/logout", { method: "POST" }); } finally { clearToken(); router.replace("/login"); } }

  const active = projects.filter(({ project }) => project.status !== "draft");
  const drafts = projects.filter(({ project }) => project.status === "draft");

  const notifications = useMemo(() => {
    const items = [];
    if (githubNotice) {
      items.push({ id: "gh-notice", tone: "warning", title: "GitHub setup needs attention", body: githubNotice });
    }
    if (projects.length === 0) {
      items.push({
        id: "no-projects",
        tone: "info",
        title: "Create your first project",
        body: "Start by adding a project name and uploading your SRS or PRD document.",
        href: "/projects/new",
        actionLabel: "New project"
      });
    }
    for (const { project } of drafts) {
      items.push({
        id: `draft-${project._id}`,
        tone: "warning",
        title: `Finish setup: ${project.name}`,
        body: "This project is still a draft. Upload your docs and complete setup to unlock Phase 2 & 3.",
        href: `/projects/${project._id}/setup`,
        actionLabel: "Continue setup"
      });
    }
    if (active.length > 0 && drafts.length === 0) {
      items.push({
        id: `active-${active[0].project._id}`,
        tone: "info",
        title: `Open ${active[0].project.name} checklist`,
        body: "Check the live 3-step roadmap inside your project for the exact next action.",
        href: `/projects/${active[0].project._id}`,
        actionLabel: "Open project"
      });
    }
    return items;
  }, [active, drafts, githubNotice, projects.length]);

  if (loading) return <main className="page-center"><div className="loading-card"><span className="loading-dot" />Getting your workspace ready…</div></main>;

  return <main className="app-layout">
    <aside className="app-sidebar">
      <Link className="brand" href="/dashboard"><span className="brand-mark"><Icon name="spark" /></span>Aether</Link>
      <div className="sidebar-caption">WORKSPACE</div>
      <nav className="sidebar-nav" aria-label="Workspace navigation">
        <button className={`sidebar-link ${tab === "Overview" ? "active" : ""}`} onClick={() => setTab("Overview")}><Icon name="spark" size={17} />Overview</button>
        <button className={`sidebar-link ${tab === "Projects" ? "active" : ""}`} onClick={() => setTab("Projects")}><Icon name="folder" size={17} />Projects<span className="sidebar-count">{projects.length}</span></button>
        <Link className="sidebar-link" href="/projects/new"><Icon name="plus" size={17} />New project</Link>
      </nav>
      <div className="sidebar-bottom">
        <div className="sidebar-account"><span className="user-avatar">{getInitials(user?.name)}</span><span><b>{user?.name || "Your account"}</b><small>Workspace member</small></span></div>
        <button className="sidebar-link sidebar-logout" onClick={logout}><Icon name="logout" size={17} />Log out</button>
      </div>
    </aside>

    <div className="app-main">
      <header className="app-topbar">
        <div><span className="eyebrow">AETHER WORKSPACE</span><span className="breadcrumb">{tab}</span></div>
        <div className="user-menu">
          <NotificationBell notifications={notifications} storageKey="dashboard" />
          <span className="user-name">{user?.name || "Your account"}</span>
          <span className="user-avatar">{getInitials(user?.name)}</span>
          <Link className="button-teal" href="/projects/new"><Icon name="plus" size={16} /> New project</Link>
        </div>
      </header>

      <section className="dashboard-content dashboard-home" id="overview">
        {githubNotice && <p className="form-error" role="alert">{githubNotice}</p>}
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">{tab === "Overview" ? "YOUR WORKSPACE" : "PROJECT LIBRARY"}</p>
            <h1>{tab === "Overview" ? `Welcome back${user?.name ? `, ${user.name.split(" ")[0]}` : ""}.` : "Your projects"}</h1>
            <p>{tab === "Overview" ? "Open a project below to follow the guided 3-step workflow, or create a new workspace." : "Click any project to continue setup, review requirements, or inspect GitHub code."}</p>
          </div>
        </div>

        {tab === "Overview" && <>
          <div className="dashboard-stats">
            <article><span className="feature-icon"><Icon name="folder" /></span><div><strong>{active.length}</strong><small>Active projects</small></div></article>
            <article><span className="feature-icon"><Icon name="clock" /></span><div><strong>{drafts.length}</strong><small>Draft setups to finish</small></div></article>
            <article><span className="feature-icon"><Icon name="spark" /></span><div><strong>{projects.length}</strong><small>Total workspaces</small></div></article>
          </div>

          <section className="quick-start-card" aria-label="How Aether works in 3 steps">
            <div className="quick-start-head">
              <div>
                <p className="eyebrow">QUICK START · HOW TO USE AETHER</p>
                <h2>3 simple steps inside every project</h2>
              </div>
              <Link className="button-secondary" href="/projects/new"><Icon name="plus" size={14} /> Start new project</Link>
            </div>
            <div className="quick-start-grid">
              <div><span className="qs-num">01</span><strong>Upload &amp; Extract</strong><p>Add your SRS/PRD PDF and let AI create a numbered list of requirements.</p></div>
              <div><span className="qs-num">02</span><strong>Approve &amp; Sync Graph</strong><p>Review requirements, approve dependencies first, then click Sync to Neo4j.</p></div>
              <div><span className="qs-num">03</span><strong>Connect GitHub &amp; Link</strong><p>Connect your repo, analyze code, and accept or reject matched code links.</p></div>
            </div>
          </section>
        </>}

        <section className="project-section" id="projects">
          <div className="section-heading">
            <div><p className="eyebrow">PROJECT LIBRARY</p><h2>Your projects</h2><p>Active projects open directly to the 3-step dashboard. Draft projects resume setup.</p></div>
            <span className="section-count">{projects.length} {projects.length === 1 ? "project" : "projects"}</span>
          </div>
          {projects.length === 0 ? (
            <div className="empty-state">
              <span className="feature-icon"><Icon name="folder" /></span>
              <h3>No projects yet</h3>
              <p>Click &ldquo;Create a project&rdquo; to name your workspace and upload your first SRS or PRD document.</p>
              <Link className="button-teal" href="/projects/new" style={{ marginTop: 12 }}><Icon name="plus" size={16} /> Create a project</Link>
            </div>
          ) : (
            <div className="project-grid">
              {projects.map(({ project, role }) => (
                <Link className={`project-tile ${project.status === "draft" ? "draft-tile" : ""}`} href={project.status === "draft" ? `/projects/${project._id}/setup` : `/projects/${project._id}`} key={project._id}>
                  <span className="project-glyph"><Icon name={project.status === "draft" ? "clock" : "folder"} /></span>
                  <span className={`role-pill ${project.status === "draft" ? "pill-warn" : ""}`}>{project.status === "draft" ? "Setup draft" : role}</span>
                  <h3>{project.name}</h3>
                  <p>{project.description || (project.status === "draft" ? "Click to finish uploading documents and setup." : "Open to view Phase 1–3 checklist, requirements & GitHub code.")}</p>
                  <span className="project-tile-meta"><Icon name="clock" size={13} /> Updated {project.updatedAt || project.createdAt ? new Date(project.updatedAt || project.createdAt).toLocaleDateString() : "Recently"}</span>
                  <span className="project-tile-link">{project.status === "draft" ? "Continue setup" : "Open project"} <Icon name="arrow" size={14} /></span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </section>
    </div>
  </main>;
}
