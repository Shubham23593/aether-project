"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import Icon from "./Icon";

const eventLabels = {
  created: "Created",
  modified: "Modified",
  deleted: "Deleted",
  renamed: "Renamed"
};

const matchSourceLabels = {
  trace_accepted: "Verified link",
  trace_pending: "Pending trace",
  keyword: "Keyword match"
};

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

export default function DevActivityPanel({ projectId }) {
  const toast = useToast();
  const [activity, setActivity] = useState(null);
  const [loading, setLoading] = useState(true);
  const [pairing, setPairing] = useState(false);
  const [error, setError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [eventFilter, setEventFilter] = useState("all");
  const [reqFilter, setReqFilter] = useState("");
  const [lastUpdated, setLastUpdated] = useState(null);

  const load = useCallback(async (silent = false) => {
    try {
      const params = new URLSearchParams({ limit: "40" });
      if (eventFilter !== "all") params.set("eventType", eventFilter);
      if (reqFilter) params.set("requirementId", reqFilter);
      const result = await apiRequest(`/activity/${projectId}?${params.toString()}`);
      setActivity(result.data);
      setError("");
      setLastUpdated(new Date());
    } catch (err) {
      if (!silent) setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [projectId, eventFilter, reqFilter]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      void load(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [load]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void load(true);
    }, 10000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, load]);

  const summary = activity?.summary || {
    totalEvents: 0,
    activeSessions: 0,
    filesTouched: 0,
    impactedRequirementsCount: 0,
    created: 0,
    modified: 0,
    deleted: 0,
    renamed: 0
  };
  const sessions = activity?.sessions || [];
  const events = activity?.events || [];
  const impacted = activity?.impactedRequirements || [];
  const expectedRepo = activity?.expectedRepository || "";
  const mismatchedSessions = sessions.filter((session) => session.status === "active" && session.repoMatch === "mismatch");

  async function manualRefresh() {
    await load(false);
    toast.info("Live activity refreshed");
  }

  async function connectInVsCode() {
    setPairing(true);
    setError("");
    try {
      const result = await apiRequest(`/activity/${projectId}/pair`, { method: "POST" });
      toast.success("Opening VS Code…", "Click 'Allow' if your browser asks to open VS Code. No login typing needed!");
      window.location.href = result.data.uri;
      window.setTimeout(() => { void load(true); }, 3500);
      window.setTimeout(() => { void load(true); }, 8000);
    } catch (err) {
      setError(err.message);
      toast.error("Could not create VS Code link", err.message);
    } finally {
      setPairing(false);
    }
  }

  async function copyInstallCmd() {
    const cmd = "code --install-extension aether-vscode-0.1.0.vsix";
    try {
      await navigator.clipboard.writeText(cmd);
      toast.success("Install command copied!", "Run it once in the folder where you downloaded the .vsix file.");
    } catch {
      toast.info("Copy manually", cmd);
    }
  }

  return (
    <section className="project-section" id="activity">
      <div className="phase-section-label">
        <span className="phase-badge">PHASE 4</span>
        <div>
          <h2>VS Code Extension &amp; Live Development Activity</h2>
          <p>See live file creates, edits, deletes, diffs, and impacted requirements as you code in VS Code.</p>
        </div>
      </div>

      <article className="workspace-card activity-card">
        <div className="card-heading">
          <div>
            <p className="eyebrow">LIVE EDITOR TRACKING</p>
            <h2><Icon name="code" size={20} /> Active Sessions &amp; Changed Files</h2>
            <p>
              {lastUpdated ? `Last checked ${lastUpdated.toLocaleTimeString()}` : "Checking VS Code activity…"}
              {autoRefresh ? " · Auto-refresh every 10s" : " · Auto-refresh paused"}
            </p>
          </div>
          <div className="activity-head-actions">
            <button type="button" className="button-secondary" onClick={() => setAutoRefresh((v) => !v)}>
              {autoRefresh ? "Pause auto-refresh" : "Resume auto-refresh"}
            </button>
            <button type="button" className="button-secondary" onClick={manualRefresh}>
              <Icon name="refresh" size={14} /> Refresh
            </button>
          </div>
        </div>

        <div className="vscode-connect-grid">
          <div className="vscode-connect-step">
            <span className="vscode-step-num">STEP 1 · ONLY ONCE</span>
            <strong>Install Aether in VS Code</strong>
            <p>Download the tiny extension file once, then open VS Code → Extensions → <b>···</b> → <b>Install from VSIX…</b> (no F5 or terminal needed!).</p>
            <div className="vscode-step-actions">
              <a className="button-secondary" href={`${API_URL}/activity/extension/download`} download>Download .vsix</a>
              <button type="button" className="text-link" onClick={copyInstallCmd}>Copy CLI command</button>
            </div>
          </div>
          <div className="vscode-connect-step vscode-connect-primary">
            <span className="vscode-step-num">STEP 2 · 1-CLICK AUTO CONNECT</span>
            <strong>{summary.activeSessions > 0 ? "VS Code is Connected & Live!" : "Link this project in VS Code"}</strong>
            <p>Opens VS Code and signs you in automatically using a 5-minute single-use code — just save any file to see it appear below.</p>
            <div className="vscode-step-actions">
              <button type="button" className="button-teal" disabled={pairing} onClick={connectInVsCode}>
                <Icon name="code" size={15} /> {pairing ? "Preparing link…" : "Connect in VS Code"}
              </button>
            </div>
          </div>
        </div>

        <div className="req-stats-bar">
          <div className={summary.activeSessions > 0 ? "stat-ok" : ""}><strong>{summary.activeSessions}</strong><small>Active VS Code</small></div>
          <div><strong>{summary.totalEvents}</strong><small>Tracked changes</small></div>
          <div><strong>{summary.filesTouched}</strong><small>Files touched</small></div>
          <div className={summary.impactedRequirementsCount > 0 ? "stat-warn" : ""}><strong>{summary.impactedRequirementsCount}</strong><small>Impacted reqs</small></div>
        </div>

        {error && <p className="form-error" role="alert">{error}</p>}

        {mismatchedSessions.length > 0 && (
          <div className="mismatch-banner" role="alert">
            <Icon name="warning" size={18} />
            <div>
              <strong>Wrong folder open in VS Code!</strong>
              <p>
                This Aether project is connected to <code>{expectedRepo}</code>, but VS Code currently has{" "}
                <code>{mismatchedSessions[0].repoFullName}</code> open. Tracking is paused in VS Code so unrelated edits are not logged here.
                Open <b>{expectedRepo}</b> in VS Code to start tracking!
              </p>
            </div>
          </div>
        )}

        {sessions.length > 0 && (
          <div className="activity-sessions">
            <h3>Connected VS Code sessions</h3>
            <div className="session-grid">
              {sessions.slice(0, 6).map((session) => (
                <div key={session.id} className={`session-pill session-${session.status} ${session.repoMatch === "mismatch" ? "session-mismatch" : ""}`}>
                  <span className="session-dot" />
                  <div>
                    <strong>{session.userName}</strong>
                    <small>
                      {session.repoFullName || "Workspace"}{session.branch ? ` · ${session.branch}` : ""}
                      {" · "}
                      {session.status === "active" ? "Live now" : session.status === "stale" ? "Idle" : "Disconnected"}
                    </small>
                  </div>
                  <span className={`status-pill ${session.repoMatch === "matched" ? "pill-ok" : session.repoMatch === "mismatch" ? "pill-warn" : "pill-muted"}`} style={{ marginLeft: "auto" }}>
                    {session.repoMatch === "matched" ? "Repo matched" : session.repoMatch === "mismatch" ? "Wrong repo" : "No Git match"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {impacted.length > 0 && (
          <div className="activity-impacted">
            <div className="activity-subhead">
              <h3>Requirements touched by recent code edits</h3>
              {reqFilter && (
                <button type="button" className="text-link" onClick={() => setReqFilter("")}>Clear filter</button>
              )}
            </div>
            <div className="dep-chip-row">
              {impacted.map((item) => (
                <button
                  key={item.requirementId}
                  type="button"
                  className={`dep-chip ${reqFilter === item.requirementId ? "dep-ok" : item.matchSource === "trace_accepted" ? "dep-ok" : "dep-pending"}`}
                  onClick={() => setReqFilter((current) => (current === item.requirementId ? "" : item.requirementId))}
                >
                  <span><b>{item.requirementName}</b> · {item.eventCount} edit{item.eventCount === 1 ? "" : "s"}</span>
                  <small>{matchSourceLabels[item.matchSource] || "Matched"}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="trace-filters">
          {[
            ["all", `All (${summary.totalEvents})`],
            ["modified", `Modified (${summary.modified})`],
            ["created", `Created (${summary.created})`],
            ["deleted", `Deleted (${summary.deleted})`],
            ["renamed", `Renamed (${summary.renamed})`]
          ].map(([key, label]) => (
            <button key={key} type="button" className={eventFilter === key ? "button-teal" : "button-secondary"} onClick={() => setEventFilter(key)}>
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <p role="status" className="muted small-text">Loading live activity…</p>
        ) : events.length === 0 ? (
          <div className="activity-empty">
            <div className="guide-inline" style={{ marginTop: 0 }}>
              <Icon name="info" size={16} />
              <div>
                <p><b>Waiting for your first edit.</b> Once you click <b>Connect in VS Code</b> above, open your project folder in VS Code, edit any source file, and press <b>Ctrl + S</b> — the diff and mapped requirements (<code>REQ-xxx</code>) appear right here automatically!</p>
              </div>
            </div>
            <Link className="text-link" href={`/projects/${projectId}/requirements`}>View approved requirements to map →</Link>
          </div>
        ) : (
          <div className="activity-feed">
            {events.map((event) => (
              <article key={event.id} className="activity-event">
                <div className="activity-event-top">
                  <div className="activity-event-title">
                    <span className={`status-pill evt-${event.eventType}`}>{eventLabels[event.eventType] || event.eventType}</span>
                    <code>{event.filePath}</code>
                    {event.previousPath && <span className="muted small-text">← {event.previousPath}</span>}
                  </div>
                  <small className="muted">
                    {event.userName} · {event.branch ? `${event.branch} · ` : ""}
                    {new Date(event.occurredAt).toLocaleString()}
                  </small>
                </div>

                <div className="activity-event-meta">
                  {(event.diffSummary?.addedLines > 0 || event.diffSummary?.removedLines > 0) && (
                    <span className="meta-tag diff-counts">
                      <b className="diff-add">+{event.diffSummary.addedLines}</b>{" "}
                      <b className="diff-del">-{event.diffSummary.removedLines}</b>
                    </span>
                  )}
                  {event.language && <span className="meta-tag">{event.language}</span>}
                  {event.changedSymbols?.map((sym) => <span key={sym} className="meta-tag sym-tag">{sym}</span>)}
                </div>

                {event.relatedRequirements?.length > 0 && (
                  <div className="dep-chip-row" style={{ marginTop: 8 }}>
                    {event.relatedRequirements.map((req) => (
                      <Link
                        key={req.requirementId}
                        href={`/projects/${projectId}/requirements`}
                        className={`dep-chip ${req.matchSource === "trace_accepted" ? "dep-ok" : req.matchSource === "trace_pending" ? "dep-pending" : ""}`}
                        title={req.description || ""}
                      >
                        <span><b>{req.requirementName}</b> · {matchSourceLabels[req.matchSource] || req.matchSource} ({Math.round(req.confidence * 100)}%)</span>
                        {req.evidence?.length > 0 && <small>{req.evidence.slice(0, 2).join(", ")}</small>}
                      </Link>
                    ))}
                  </div>
                )}

                {event.diffSummary?.hunks && (
                  <details className="activity-diff">
                    <summary>View changed code diff</summary>
                    <pre>{event.diffSummary.hunks}</pre>
                  </details>
                )}
              </article>
            ))}
          </div>
        )}
      </article>
    </section>
  );
}
