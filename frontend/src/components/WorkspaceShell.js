"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import Icon from "./Icon";
import NotificationBell from "./NotificationBell";
import GlobalSearchModal from "./GlobalSearchModal";
import { useTheme } from "./ThemeProvider";

export const WORKSPACE_VIEWS = [
  { id: "overview", label: "Overview", icon: "home" },
  { id: "documents", label: "Documents", icon: "doc" },
  { id: "requirements", label: "Requirements", icon: "listCheck" },
  { id: "intent-graph", label: "Intent Graph", icon: "graph" },
  { id: "codebase", label: "Codebase", icon: "code" },
  { id: "activity", label: "Live Activity", icon: "activity" },
  { id: "integrations", label: "Integrations", icon: "plug" },
  { id: "settings", label: "Settings", icon: "settings" }
];

function initials(name = "A") {
  return name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "A";
}

export default function WorkspaceShell({
  projectId,
  projectName,
  projects = [],
  user,
  activeView = "overview",
  notifications = [],
  activeJobsCount = 0,
  onSelectView,
  onSwitchProject,
  onLogout,
  children
}) {
  const { theme, toggleTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        setCollapsed(window.localStorage.getItem("aether_sidebar_collapsed") === "1");
      } catch { /* ignore */ }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    function onKey(event) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  function toggleCollapse() {
    setCollapsed((prev) => {
      const next = !prev;
      try { window.localStorage.setItem("aether_sidebar_collapsed", next ? "1" : "0"); } catch { /* ignore */ }
      return next;
    });
  }

  const currentMeta = WORKSPACE_VIEWS.find((v) => v.id === activeView) || WORKSPACE_VIEWS[0];

  return (
    <div className={`ws-shell ${collapsed ? "ws-collapsed" : ""}`}>
      {mobileOpen && <div className="ws-drawer-backdrop" onClick={() => setMobileOpen(false)} aria-hidden="true" />}

      <aside className={`ws-sidebar ${mobileOpen ? "ws-sidebar-open" : ""}`} aria-label="Workspace navigation">
        <div className="ws-sidebar-top">
          <Link className="ws-brand" href="/dashboard">
            <span className="brand-mark"><Icon name="spark" size={16} /></span>
            {!collapsed && <span>Aether</span>}
          </Link>
          <button type="button" className="icon-btn ws-collapse-btn" onClick={toggleCollapse} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            <Icon name="sidebar" size={16} />
          </button>
          <button type="button" className="icon-btn ws-mobile-close" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="ws-switcher-wrap">
          <button
            type="button"
            className="ws-switcher-btn"
            onClick={() => setSwitcherOpen((v) => !v)}
            aria-expanded={switcherOpen}
            title={projectName || "Switch project"}
          >
            <span className="ws-proj-avatar">{initials(projectName || "P")}</span>
            {!collapsed && (
              <>
                <span className="ws-switcher-name">{projectName || "Select project"}</span>
                <Icon name="chevronDown" size={14} />
              </>
            )}
          </button>
          {switcherOpen && (
            <div className="ws-switcher-menu" role="menu">
              <div className="ws-switcher-head">Switch project</div>
              {projects.map(({ project }) => (
                <button
                  key={project._id}
                  type="button"
                  role="menuitem"
                  className={`ws-switcher-item ${project._id === projectId ? "active" : ""}`}
                  onClick={() => {
                    setSwitcherOpen(false);
                    setMobileOpen(false);
                    onSwitchProject(project._id);
                  }}
                >
                  <Icon name="folder" size={14} />
                  <span>{project.name}</span>
                  {project._id === projectId && <Icon name="check" size={13} />}
                </button>
              ))}
              <div className="ws-switcher-foot">
                <Link href="/dashboard" onClick={() => setSwitcherOpen(false)}>All projects</Link>
                <Link href="/projects/new" onClick={() => setSwitcherOpen(false)}>+ New</Link>
              </div>
            </div>
          )}
        </div>

        <nav className="ws-nav">
          {WORKSPACE_VIEWS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`ws-nav-item ${activeView === item.id ? "active" : ""}`}
              onClick={() => {
                onSelectView(item.id);
                setMobileOpen(false);
              }}
              title={collapsed ? item.label : undefined}
              aria-current={activeView === item.id ? "page" : undefined}
            >
              <Icon name={item.icon} size={17} />
              {!collapsed && <span>{item.label}</span>}
            </button>
          ))}
        </nav>

        <div className="ws-sidebar-foot">
          <div className="ws-user-row">
            <span className="user-avatar">{initials(user?.name || "U")}</span>
            {!collapsed && (
              <div className="ws-user-copy">
                <strong>{user?.name || "Account"}</strong>
                <small>{user?.email || ""}</small>
              </div>
            )}
          </div>
          <button type="button" className="ws-nav-item ws-logout-btn" onClick={onLogout} title={collapsed ? "Log out" : undefined}>
            <Icon name="logout" size={16} />
            {!collapsed && <span>Log out</span>}
          </button>
        </div>
      </aside>

      <div className="ws-main">
        <header className="ws-topbar">
          <div className="ws-topbar-left">
            <button type="button" className="icon-btn ws-menu-btn" onClick={() => setMobileOpen(true)} aria-label="Open navigation">
              <Icon name="menu" size={18} />
            </button>
            <nav className="ws-breadcrumbs" aria-label="Breadcrumb">
              <Link href="/dashboard">Projects</Link>
              <span>/</span>
              <button type="button" onClick={() => onSelectView("overview")}>{projectName || "Project"}</button>
              <span>/</span>
              <strong>{currentMeta.label}</strong>
            </nav>
          </div>

          <div className="ws-topbar-right">
            <button type="button" className="ws-search-trigger" onClick={() => setSearchOpen(true)} aria-label="Search project">
              <Icon name="search" size={14} />
              <span className="ws-search-label">Search project…</span>
              <kbd>Ctrl K</kbd>
            </button>

            {activeJobsCount > 0 && (
              <button type="button" className="ws-jobs-pill" onClick={() => onSelectView("overview")} title="Background tasks running">
                <span className="pulse-dot" />
                <span>{activeJobsCount} running</span>
              </button>
            )}

            <NotificationBell
              notifications={notifications.map((n) => ({
                ...n,
                onAction: n.view ? () => onSelectView(n.view) : undefined
              }))}
              storageKey={String(projectId)}
            />

            <button
              type="button"
              className="icon-btn ws-theme-btn"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
            >
              <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
            </button>
          </div>
        </header>

        <main className="ws-content">{children}</main>
      </div>

      <GlobalSearchModal
        open={searchOpen}
        projectId={projectId}
        onClose={() => setSearchOpen(false)}
        onNavigate={(view, extra) => onSelectView(view, extra)}
      />
    </div>
  );
}
