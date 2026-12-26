"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import CodebaseIntegration from "./CodebaseIntegration";
import McpAgentsWorkspace from "./McpAgentsWorkspace";
import Icon from "./Icon";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

export default function IntegrationWorkspace({
  projectId,
  userId,
  onNavigate,
  initialMcpTab = "connections",
  initialMcpTask = "",
  initialPairCode = "",
  refreshSignal = 0,
  onSelectMcpTask
}) {
  const toast = useToast();
  const [health, setHealth] = useState(null);
  const [pairing, setPairing] = useState(false);
  const [sessions, setSessions] = useState([]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch(`${API_URL}/health/ready`).then((r) => r.json()).catch(() => null),
      apiRequest(`/activity/${projectId}?limit=5`).catch(() => null)
    ]).then(([h, act]) => {
      if (!active) return;
      if (h) setHealth(h);
      if (act?.data?.sessions) setSessions(act.data.sessions);
    });
    return () => { active = false; };
  }, [projectId]);

  async function pairVsCode() {
    setPairing(true);
    try {
      const res = await apiRequest(`/activity/${projectId}/pair`, { method: "POST" });
      toast.success("Opening VS Code…", "Click Allow if your browser asks.");
      window.location.href = res.data.uri;
    } catch (err) {
      toast.error("Could not pair VS Code", err.message);
    } finally { setPairing(false); }
  }

  const activeCount = sessions.filter((s) => s.status === "active").length;

  return (
    <div className="view-stack">
      <div className="view-header">
        <div>
          <h1>Integrations</h1>
          <p className="view-sub">Manage your connected GitHub repository, VS Code extension, and live service health.</p>
        </div>
      </div>

      {/* GitHub integration (reuses hardened CodebaseIntegration cleanly without duplicating logic) */}
      <CodebaseIntegration projectId={projectId} userId={userId} hideIntelligence />

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2><Icon name="code" size={18} /> VS Code Extension</h2>
            <p className="muted small-text">Stream file changes, branch updates, and requirement impacts from your editor with one-click pairing.</p>
          </div>
          <span className={`badge badge-${activeCount > 0 ? "success" : "neutral"}`}>{activeCount > 0 ? `${activeCount} active` : "Disconnected"}</span>
        </div>
        <div className="view-actions">
          <a className="btn btn-secondary" href={`${API_URL}/activity/extension/download`} download>
            <Icon name="download" size={14} /> Download .vsix
          </a>
          <button type="button" className="btn btn-primary" disabled={pairing} onClick={pairVsCode}>
            <Icon name="link" size={14} /> {pairing ? "Preparing…" : "Connect in VS Code"}
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => onNavigate("activity")}>Open Live Activity</button>
        </div>
      </section>

      {/* AI Agents (Local MCP stdio with human preview & approval) */}
      <McpAgentsWorkspace
        projectId={projectId}
        initialSubTab={initialMcpTab}
        initialTaskId={initialMcpTask}
        initialPairCode={initialPairCode}
        refreshSignal={refreshSignal}
        onSelectTaskUrl={onSelectMcpTask}
      />

      <section className="panel">
        <div className="panel-head">
          <h2><Icon name="database" size={18} /> Service Availability</h2>
        </div>
        {!health ? <p className="muted small-text">Checking services…</p> : (
          <div className="metrics-grid metrics-compact">
            <div className="metric-card">
              <span className="metric-label">MongoDB</span>
              <strong className={health.services?.mongodb === "connected" ? "text-success" : "text-danger"}>{health.services?.mongodb || "unknown"}</strong>
            </div>
            <div className="metric-card">
              <span className="metric-label">Neo4j Graph</span>
              <strong className={health.services?.neo4j === "connected" ? "text-success" : "text-warning"}>{health.services?.neo4j || "unknown"}</strong>
            </div>
            <div className="metric-card">
              <span className="metric-label">AI Service</span>
              <strong className={health.services?.aiService === "connected" ? "text-success" : "text-warning"}>{health.services?.aiService || "unknown"}</strong>
            </div>
            <div className="metric-card">
              <span className="metric-label">Job Queue</span>
              <strong>{health.queue?.redisConfigured ? "Redis configured" : "Local durable"}</strong>
              <small>{health.queue?.failedGraphSyncs || 0} failed sync(s)</small>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
