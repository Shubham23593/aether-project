"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import { EmptyState, ErrorState, LoadingSkeleton } from "./StateViews";
import Icon from "./Icon";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

export default function DevelopmentActivity({ projectId, onOpenRequirements, refreshSignal }) {
  const toast = useToast();
  const [activity, setActivity] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [eventFilter, setEventFilter] = useState("all");
  const [reqFilter, setReqFilter] = useState("");
  const [fileSearch, setFileSearch] = useState("");
  const [groupBy, setGroupBy] = useState("timeline");
  const [lastUpdated, setLastUpdated] = useState(null);

  const load = useCallback(async (silent = false) => {
    try {
      const params = new URLSearchParams({ limit: "60" });
      if (eventFilter !== "all") params.set("eventType", eventFilter);
      if (reqFilter) params.set("requirementId", reqFilter);
      if (fileSearch.trim()) params.set("file", fileSearch.trim());
      const res = await apiRequest(`/activity/${projectId}?${params.toString()}`);
      setActivity(res.data);
      setError("");
      setLastUpdated(new Date());
    } catch (err) {
      if (!silent) setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [projectId, eventFilter, reqFilter, fileSearch]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(false); }, 180);
    return () => window.clearTimeout(timer);
  }, [load, refreshSignal]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => { void load(true); }, 10000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);

  async function connectVsCode() {
    setPairing(true);
    try {
      const res = await apiRequest(`/activity/${projectId}/pair`, { method: "POST" });
      toast.success("Opening VS Code…", "Click Allow if your browser prompts to open VS Code.");
      window.location.href = res.data.uri;
      window.setTimeout(() => { void load(true); }, 3500);
    } catch (err) {
      toast.error("Could not generate pairing link", err.message);
    } finally { setPairing(false); }
  }

  async function revokeSession(sessionId) {
    try {
      await apiRequest(`/activity/${projectId}/sessions/${sessionId}`, { method: "DELETE" });
      toast.info("Session revoked");
      await load(true);
    } catch (err) {
      toast.error("Revoke failed", err.message);
    }
  }

  const summary = activity?.summary || { totalEvents: 0, activeSessions: 0, filesTouched: 0, impactedRequirementsCount: 0, created: 0, modified: 0, deleted: 0, renamed: 0 };
  const sessions = activity?.sessions || [];
  const events = activity?.events || [];
  const impacted = activity?.impactedRequirements || [];
  const expectedRepo = activity?.expectedRepository || "";
  const mismatchedSessions = sessions.filter((s) => s.status === "active" && s.repoMatch === "mismatch");

  const groupedByFile = events.reduce((acc, ev) => {
    if (!acc[ev.filePath]) acc[ev.filePath] = [];
    acc[ev.filePath].push(ev);
    return acc;
  }, {});

  return (
    <div className="view-stack">
      <div className="view-header">
        <div>
          <h1>Live Activity</h1>
          <p className="view-sub">
            Real-time editor sessions, file changes, branch updates, and related requirements.
            {lastUpdated ? ` · Updated ${lastUpdated.toLocaleTimeString()}` : ""}
          </p>
        </div>
        <div className="view-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAutoRefresh((v) => !v)}>
            {autoRefresh ? "Pause live" : "Resume live"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => load(false)}>
            <Icon name="refresh" size={14} /> Refresh
          </button>
          <button type="button" className="btn btn-primary btn-sm" disabled={pairing} onClick={connectVsCode}>
            <Icon name="code" size={14} /> {pairing ? "Opening…" : "Connect in VS Code"}
          </button>
        </div>
      </div>

      <div className="vscode-connect-grid">
        <div className="vscode-connect-step">
          <span className="vscode-step-num">STEP 1 · INSTALL ONCE</span>
          <strong>Download Aether VS Code Extension</strong>
          <p>Install from VS Code → Extensions → <b>···</b> → <b>Install from VSIX…</b> (metadata-only tracking by default for privacy).</p>
          <a className="btn btn-secondary btn-sm" style={{ width: "fit-content" }} href={`${API_URL}/activity/extension/download`} download>
            <Icon name="download" size={14} /> Download .vsix
          </a>
        </div>
        <div className="vscode-connect-step vscode-connect-primary">
          <span className="vscode-step-num">STEP 2 · AUTO-CONNECT</span>
          <strong>{summary.activeSessions > 0 ? `${summary.activeSessions} active session(s)` : "Pair this project with VS Code"}</strong>
          <p>Uses a short-lived, single-use pairing code stored securely in VS Code SecretStorage. No permanent tokens copied manually.</p>
          <button type="button" className="btn btn-primary btn-sm" style={{ width: "fit-content" }} disabled={pairing} onClick={connectVsCode}>
            <Icon name="link" size={14} /> {pairing ? "Preparing link…" : "Connect in VS Code"}
          </button>
        </div>
      </div>

      <div className="metrics-grid metrics-compact">
        <div className="metric-card"><span className="metric-label">Active Editors</span><strong>{summary.activeSessions}</strong></div>
        <div className="metric-card"><span className="metric-label">Tracked Events</span><strong>{summary.totalEvents}</strong></div>
        <div className="metric-card"><span className="metric-label">Files Touched</span><strong>{summary.filesTouched}</strong></div>
        <div className="metric-card"><span className="metric-label">Impacted Reqs</span><strong>{summary.impactedRequirementsCount}</strong></div>
      </div>

      {mismatchedSessions.length > 0 && (
        <div className="alert-strip alert-warning" role="alert">
          <Icon name="warning" size={16} />
          <span>
            <b>Wrong folder open in VS Code:</b> project expects <code>{expectedRepo}</code>, but editor opened <code>{mismatchedSessions[0].repoFullName}</code>. Tracking is paused automatically in VS Code.
          </span>
        </div>
      )}

      {sessions.length > 0 && (
        <section className="panel">
          <h3>Connected Sessions</h3>
          <div className="session-grid">
            {sessions.slice(0, 6).map((s) => (
              <div key={s.id} className={`session-pill session-${s.status} ${s.repoMatch === "mismatch" ? "session-mismatch" : ""}`}>
                <span className="session-dot" />
                <div className="session-copy">
                  <strong>{s.userName}</strong>
                  <small className="muted">{s.repoFullName || "Workspace"}{s.branch ? ` · ${s.branch}` : ""} · {s.status}</small>
                </div>
                <span className={`badge badge-${s.repoMatch === "matched" ? "success" : s.repoMatch === "mismatch" ? "warning" : "neutral"}`}>
                  {s.repoMatch === "matched" ? "Matched" : s.repoMatch === "mismatch" ? "Wrong repo" : "Unverified"}
                </span>
                {s.status !== "disconnected" && (
                  <button type="button" className="icon-btn" title="Revoke session" onClick={() => revokeSession(s.id)}><Icon name="close" size={12} /></button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {impacted.length > 0 && (
        <section className="panel">
          <div className="panel-head">
            <h3>Requirements Touched by Recent Edits</h3>
            {reqFilter && <button type="button" className="text-link" onClick={() => setReqFilter("")}>Clear filter</button>}
          </div>
          <div className="chip-row">
            {impacted.map((item) => (
              <button
                key={item.requirementId}
                type="button"
                className={`dep-chip ${reqFilter === item.requirementId ? "dep-ok" : item.matchSource === "trace_accepted" ? "dep-ok" : "dep-pending"}`}
                onClick={() => setReqFilter((cur) => (cur === item.requirementId ? "" : item.requirementId))}
              >
                <span><b>{item.requirementName}</b> · {item.eventCount}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <div className="toolbar-row">
        <input className="input" placeholder="Filter by file path…" value={fileSearch} onChange={(e) => setFileSearch(e.target.value)} />
        <select className="select" value={eventFilter} onChange={(e) => setEventFilter(e.target.value)}>
          <option value="all">All events ({summary.totalEvents})</option>
          <option value="modified">Modified ({summary.modified})</option>
          <option value="created">Created ({summary.created})</option>
          <option value="deleted">Deleted ({summary.deleted})</option>
          <option value="renamed">Renamed ({summary.renamed})</option>
          <option value="branch_changed">Branch changed</option>
        </select>
        <select className="select" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
          <option value="timeline">Timeline view</option>
          <option value="file">Group by file</option>
        </select>
      </div>

      {loading ? <LoadingSkeleton rows={4} /> : error ? <ErrorState message={error} onRetry={() => load(false)} /> : events.length === 0 ? (
        <EmptyState icon="activity" title="No development events recorded" description="Pair VS Code above, open the matching repository folder, and save any file to see live tracking here." />
      ) : groupBy === "file" ? (
        <div className="view-stack">
          {Object.entries(groupedByFile).map(([filePath, list]) => (
            <section key={filePath} className="panel">
              <div className="panel-head">
                <code className="mono">{filePath}</code>
                <span className="badge badge-neutral">{list.length} event(s)</span>
              </div>
              <div className="chip-row">
                {list.slice(0, 6).map((ev) => (
                  <span key={ev.id} className="badge badge-info">{ev.eventType} · {new Date(ev.occurredAt).toLocaleTimeString()}</span>
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="activity-feed">
          {events.map((ev) => (
            <article key={ev.id} className="activity-event">
              <div className="activity-event-top">
                <div className="activity-event-title">
                  <span className={`badge badge-${ev.eventType === "deleted" ? "danger" : ev.eventType === "created" ? "success" : ev.eventType === "branch_changed" ? "warning" : "info"}`}>
                    {ev.eventType.replaceAll("_", " ")}
                  </span>
                  <code className="mono">{ev.filePath}</code>
                  {ev.previousPath && <small className="muted">← {ev.previousPath}</small>}
                </div>
                <small className="muted">{ev.userName}{ev.branch ? ` · ${ev.branch}` : ""} · {new Date(ev.occurredAt).toLocaleString()}</small>
              </div>
              {(ev.diffSummary?.addedLines > 0 || ev.diffSummary?.removedLines > 0 || ev.changedSymbols?.length > 0) && (
                <div className="chip-row" style={{ marginTop: 8 }}>
                  {(ev.diffSummary?.addedLines > 0 || ev.diffSummary?.removedLines > 0) && (
                    <span className="badge badge-neutral"><b className="text-success">+{ev.diffSummary.addedLines}</b> / <b className="text-danger">-{ev.diffSummary.removedLines}</b></span>
                  )}
                  {ev.changedSymbols?.map((sym) => <span key={sym} className="badge badge-info">{sym}</span>)}
                </div>
              )}
              {ev.relatedRequirements?.length > 0 && (
                <div className="chip-row" style={{ marginTop: 8 }}>
                  {ev.relatedRequirements.map((req) => (
                    <button key={req.requirementId} type="button" className={`dep-chip ${req.matchSource === "trace_accepted" ? "dep-ok" : "dep-pending"}`} onClick={() => onOpenRequirements?.(req.requirementId)}>
                      <span><b>{req.requirementName}</b> · {Math.round(req.confidence * 100)}%</span>
                    </button>
                  ))}
                </div>
              )}
              {ev.diffSummary?.hunks && (
                <details className="activity-diff">
                  <summary>View redacted diff summary</summary>
                  <pre>{ev.diffSummary.hunks}</pre>
                </details>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
