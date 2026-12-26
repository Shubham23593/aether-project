"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import { ErrorState, LoadingSkeleton } from "./StateViews";
import Icon from "./Icon";

export default function ProjectOverview({ projectId, onNavigate, refreshSignal }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyJobId, setBusyJobId] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await apiRequest(`/projects/${projectId}/overview`);
      setData(res.data);
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void load(); });
    return () => window.cancelAnimationFrame(frame);
  }, [load, refreshSignal]);

  async function retryJob(jobId) {
    setBusyJobId(jobId);
    try {
      await apiRequest(`/projects/${projectId}/jobs/${jobId}/retry`, { method: "POST" });
      toast.info("Job queued for retry");
      await load();
    } catch (err) {
      toast.error("Retry failed", err.message);
    } finally { setBusyJobId(""); }
  }

  async function cancelJob(jobId) {
    setBusyJobId(jobId);
    try {
      await apiRequest(`/projects/${projectId}/jobs/${jobId}/cancel`, { method: "POST" });
      toast.info("Cancellation requested");
      await load();
    } catch (err) {
      toast.error("Cancel failed", err.message);
    } finally { setBusyJobId(""); }
  }

  async function retrySync() {
    try {
      await apiRequest(`/projects/${projectId}/graph/retry-sync`, { method: "POST" });
      toast.info("Graph sync queued");
      await load();
    } catch (err) {
      toast.error("Could not retry sync", err.message);
    }
  }

  if (loading) return <LoadingSkeleton rows={5} height={74} />;
  if (error || !data) return <ErrorState message={error} onRetry={load} />;

  const { project, metrics, repository, graphSync, checklist, nextAction, recentEvents, jobs } = data;
  const completedSteps = checklist.filter((c) => c.done).length;

  return (
    <div className="view-stack">
      <div className="view-header">
        <div>
          <h1>{project.name}</h1>
          <p className="view-sub">{project.description || "Manage documents, approved requirements, codebase analysis, and live activity."}</p>
        </div>
        <div className="view-actions">
          <button type="button" className="btn btn-secondary" onClick={load}><Icon name="refresh" size={14} /> Refresh</button>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate(nextAction.view)}>
            {nextAction.label} <Icon name="arrow" size={14} />
          </button>
        </div>
      </div>

      <section className="next-action-banner">
        <div>
          <span className="banner-kicker">RECOMMENDED NEXT ACTION</span>
          <h2>{nextAction.label}</h2>
          <p>{nextAction.description}</p>
        </div>
        <button type="button" className="btn btn-accent" onClick={() => onNavigate(nextAction.view)}>
          Open {nextAction.view.replaceAll("-", " ")} <Icon name="arrow" size={14} />
        </button>
      </section>

      <div className="metrics-grid">
        <button type="button" className="metric-card" onClick={() => onNavigate("documents")}>
          <span className="metric-label">Documents</span>
          <strong>{metrics.documents}</strong>
          <small>{metrics.indexedDocuments} indexed for Q&amp;A</small>
        </button>
        <button type="button" className="metric-card" onClick={() => onNavigate("requirements")}>
          <span className="metric-label">Requirements</span>
          <strong>{metrics.requirementsTotal}</strong>
          <small>{metrics.requirementsApproved} approved · {metrics.requirementsPending} pending</small>
        </button>
        <button type="button" className="metric-card" onClick={() => onNavigate("intent-graph")}>
          <span className="metric-label">Graph Sync</span>
          <strong className={`sync-text sync-${graphSync.status}`}>
            {graphSync.status === "synced" ? "Synced" : graphSync.status === "pending" ? "Syncing" : graphSync.status === "failed" ? "Failed" : "Not synced"}
          </strong>
          <small>{graphSync.lastSyncedAt ? `Last ${new Date(graphSync.lastSyncedAt).toLocaleString()}` : "Sync approved items to Neo4j"}</small>
        </button>
        <button type="button" className="metric-card" onClick={() => onNavigate("codebase")}>
          <span className="metric-label">Repository</span>
          <strong>{repository ? repository.analysisStatus.replaceAll("_", " ") : "Unlinked"}</strong>
          <small>{repository ? `${repository.fullName} (${repository.branch})` : "Connect a GitHub repository"}</small>
        </button>
        <button type="button" className="metric-card" onClick={() => onNavigate("activity")}>
          <span className="metric-label">Active Editors</span>
          <strong>{metrics.activeSessions}</strong>
          <small>{metrics.recentChanges} recent tracked change(s)</small>
        </button>
        <button type="button" className="metric-card" onClick={() => onNavigate("codebase", { tab: "traces" })}>
          <span className="metric-label">Trace Links</span>
          <strong>{metrics.acceptedTraces}</strong>
          <small>{metrics.pendingTraces} pending review</small>
        </button>
      </div>

      {metrics.pendingMcpReviews > 0 && (
        <div className="alert-strip" role="status">
          <Icon name="shield" size={16} />
          <span><b>{metrics.pendingMcpReviews} AI agent context preview{metrics.pendingMcpReviews === 1 ? "" : "s"} awaiting approval.</b> Review and approve disclosure before an agent can retrieve task context.</span>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onNavigate("integrations", { tab: "agents", mcpTab: "tasks" })}>Review now</button>
        </div>
      )}

      {graphSync.status === "failed" && (
        <div className="alert-strip alert-danger" role="alert">
          <Icon name="warning" size={16} />
          <span><b>Intent Graph sync failed:</b> {graphSync.lastError || "Neo4j is temporarily unavailable."}</span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={retrySync}>Retry sync</button>
        </div>
      )}

      <div className="overview-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Setup Checklist</h2>
              <p className="muted small-text">{completedSteps} of {checklist.length} completed based on live project data</p>
            </div>
          </div>
          <ul className="checklist-list">
            {checklist.map((item, idx) => (
              <li key={item.id}>
                <button type="button" className={`checklist-row ${item.done ? "done" : ""}`} onClick={() => onNavigate(item.view)}>
                  <span className="checklist-num">{item.done ? <Icon name="check" size={14} /> : idx + 1}</span>
                  <span>{item.label}</span>
                  <Icon name="chevron" size={14} />
                </button>
              </li>
            ))}
          </ul>
        </section>

        <div className="view-stack">
          <section className="panel">
            <div className="panel-head">
              <h2>Recent Activity</h2>
              <button type="button" className="text-link" onClick={() => onNavigate("activity")}>View all →</button>
            </div>
            {recentEvents.length === 0 ? (
              <p className="muted small-text">No editor activity recorded yet. Connect VS Code from Integrations or Live Activity.</p>
            ) : (
              <ul className="timeline-list">
                {recentEvents.map((ev) => (
                  <li key={ev.id} className="timeline-row">
                    <span className={`badge badge-${ev.eventType === "deleted" ? "danger" : ev.eventType === "created" ? "success" : "info"}`}>{ev.eventType.replaceAll("_", " ")}</span>
                    <div className="timeline-copy">
                      <code className="mono">{ev.filePath}</code>
                      <small className="muted">{ev.userName} · {new Date(ev.occurredAt).toLocaleString()}</small>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="panel">
            <div className="panel-head">
              <h2>Background Jobs</h2>
              <span className="badge badge-neutral">{jobs.length}</span>
            </div>
            {jobs.length === 0 ? (
              <p className="muted small-text">No queued or recent background jobs.</p>
            ) : (
              <ul className="jobs-list">
                {jobs.slice(0, 6).map((job) => (
                  <li key={job.jobId} className="job-row">
                    <div className="job-copy">
                      <strong>{job.type.replaceAll("_", " ")}</strong>
                      <small className="muted">{job.stage || job.status} · {job.progress}%</small>
                      {job.errorMessage && <small className="text-danger">{job.errorMessage}</small>}
                    </div>
                    <span className={`badge badge-${job.status === "completed" ? "success" : job.status === "failed" ? "danger" : job.status === "cancelled" ? "neutral" : "info"}`}>
                      {job.status}
                    </span>
                    {(job.status === "queued" || job.status === "running") && (
                      <button type="button" className="btn btn-secondary btn-xs" disabled={busyJobId === job.jobId} onClick={() => cancelJob(job.jobId)}>Cancel</button>
                    )}
                    {(job.status === "failed" || job.status === "cancelled") && (
                      <button type="button" className="btn btn-secondary btn-xs" disabled={busyJobId === job.jobId} onClick={() => retryJob(job.jobId)}>Retry</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
