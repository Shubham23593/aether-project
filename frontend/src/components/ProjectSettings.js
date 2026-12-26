"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import ConfirmDialog from "./ConfirmDialog";
import Icon from "./Icon";

export default function ProjectSettings({ projectId, project, onProjectUpdated }) {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState(project?.name || "");
  const [description, setDescription] = useState(project?.description || "");
  const [saving, setSaving] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      setName(project?.name || "");
      setDescription(project?.description || "");
    });
    return () => window.cancelAnimationFrame(frame);
  }, [project?.name, project?.description]);

  useEffect(() => {
    let active = true;
    apiRequest(`/activity/${projectId}?limit=5`)
      .then((res) => { if (active) setSessions(res.data.sessions || []); })
      .catch(() => undefined);
    return () => { active = false; };
  }, [projectId]);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest(`/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify({ name: name.trim(), description: description.trim() })
      });
      onProjectUpdated?.(res.data);
      toast.success("Project updated");
    } catch (err) {
      toast.error("Save failed", err.message);
    } finally { setSaving(false); }
  }

  async function toggleArchive() {
    const nextStatus = project?.status === "archived" ? "active" : "archived";
    try {
      const res = await apiRequest(`/projects/${projectId}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus })
      });
      onProjectUpdated?.(res.data);
      toast.success(nextStatus === "archived" ? "Project archived" : "Project restored");
    } catch (err) {
      toast.error("Action failed", err.message);
    }
  }

  async function revokeSession(sessionId) {
    try {
      await apiRequest(`/activity/${projectId}/sessions/${sessionId}`, { method: "DELETE" });
      setSessions((cur) => cur.map((s) => (s.id === sessionId ? { ...s, status: "disconnected" } : s)));
      toast.info("Session revoked");
    } catch (err) {
      toast.error("Could not revoke session", err.message);
    }
  }

  async function removeProject() {
    setDeleting(true);
    try {
      await apiRequest(`/projects/${projectId}`, { method: "DELETE" });
      toast.success("Project deleted");
      router.replace("/dashboard");
    } catch (err) {
      toast.error("Could not delete project", err.message);
      setDeleting(false);
    }
  }

  return (
    <div className="view-stack">
      <div className="view-header">
        <div>
          <h1>Project Settings</h1>
          <p className="view-sub">Update project metadata, manage editor sessions, or archive/delete this workspace.</p>
        </div>
      </div>

      <form className="panel form-grid" onSubmit={save}>
        <h2>General</h2>
        <label className="field">
          <span>Project name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
        </label>
        <label className="field">
          <span>Description</span>
          <textarea className="textarea" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} />
        </label>
        <div className="meta-line">
          <span>Project ID: <code className="mono">{projectId}</code></span>
          <span>Status: <span className={`badge badge-${project?.status === "archived" ? "warning" : "success"}`}>{project?.status}</span></span>
          <span>Created: {project?.createdAt ? new Date(project.createdAt).toLocaleDateString() : "—"}</span>
        </div>
        <div>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </form>

      <section className="panel">
        <h2>Authorized Editor Sessions</h2>
        <p className="muted small-text">Revoke any connected VS Code workspace session immediately.</p>
        {sessions.length === 0 ? (
          <p className="muted small-text">No VS Code sessions recorded for this project.</p>
        ) : (
          <ul className="jobs-list">
            {sessions.map((s) => (
              <li key={s.id} className="job-row">
                <div className="job-copy">
                  <strong>{s.userName} · {s.repoFullName || "Workspace"}</strong>
                  <small className="muted">{s.branch || "—"} · Last seen {new Date(s.lastHeartbeatAt).toLocaleString()}</small>
                </div>
                <span className={`badge badge-${s.status === "active" ? "success" : "neutral"}`}>{s.status}</span>
                {s.status !== "disconnected" && (
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => revokeSession(s.id)}>Revoke</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="panel danger-panel">
        <h2>Danger Zone</h2>
        <div className="danger-row">
          <div>
            <strong>{project?.status === "archived" ? "Restore project" : "Archive project"}</strong>
            <p className="muted small-text">Archived projects stay intact and can be restored anytime.</p>
          </div>
          <button type="button" className="btn btn-secondary" onClick={toggleArchive}>
            {project?.status === "archived" ? "Restore" : "Archive"}
          </button>
        </div>
        <div className="danger-row">
          <div>
            <strong>Delete this project</strong>
            <p className="muted small-text">Permanently removes documents, requirements, graph projections, repository mapping, and activity logs.</p>
          </div>
          <button type="button" className="btn btn-danger" onClick={() => setConfirmDelete(true)}>
            <Icon name="trash" size={14} /> Delete project
          </button>
        </div>
      </section>

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete "${project?.name}" permanently?`}
        description="This action cannot be undone. All documents, requirements, graph projections, and activity records for this project will be deleted."
        confirmLabel="Yes, delete permanently"
        danger
        busy={deleting}
        onConfirm={removeProject}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
