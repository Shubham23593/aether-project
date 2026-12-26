"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import ConfirmDialog from "./ConfirmDialog";
import { EmptyState, ErrorState, LoadingSkeleton } from "./StateViews";
import Icon from "./Icon";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

const STATUS_BADGE = {
  active: "success",
  approved: "success",
  ok: "success",
  paired: "info",
  idle: "neutral",
  closed: "neutral",
  preparing: "info",
  pending: "warning",
  pending_review: "warning",
  approval_required: "warning",
  stale: "warning",
  expired: "danger",
  revoked: "danger",
  rejected: "danger",
  cancelled: "neutral",
  failed: "danger"
};

function buildClientSnippet(clientType, profileName, entryPath, apiUrl) {
  const safeProfile = profileName || "antigravity-default";
  const safePath = entryPath || "C:\\path with spaces\\aether-project\\backend\\dist\\scripts\\mcp-server.js";
  const safeApi = apiUrl || API_URL;
  const serverEntry = {
    command: "node",
    args: [safePath, "--profile", safeProfile],
    env: {
      AETHER_MCP_PROFILE: safeProfile,
      AETHER_MCP_API_URL: safeApi
    }
  };
  if (clientType === "claude_code") {
    return JSON.stringify({ mcpServers: { "aether-mcp": { type: "stdio", ...serverEntry } } }, null, 2);
  }
  return JSON.stringify({ mcpServers: { "aether-mcp": serverEntry } }, null, 2);
}

export default function McpAgentsWorkspace({
  projectId,
  initialSubTab = "connections",
  initialTaskId = "",
  initialPairCode = "",
  refreshSignal = 0,
  onSelectTaskUrl
}) {
  const toast = useToast();
  const base = `/projects/${projectId}/mcp`;
  const [subTab, setSubTab] = useState(
    initialTaskId ? "tasks" : ["connections", "tasks", "activity"].includes(initialSubTab) ? initialSubTab : "connections"
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [connections, setConnections] = useState([]);
  const [pendingPairings, setPendingPairings] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [activity, setActivity] = useState({ sessions: [], audits: [] });

  // Wizard & Pairing state
  const [wizardOpen, setWizardOpen] = useState(false);
  const [agentName, setAgentName] = useState("My Antigravity Agent");
  const [clientType, setClientType] = useState("antigravity");
  const [agentScope, setAgentScope] = useState("requirements_and_code");
  const [entryPath, setEntryPath] = useState("C:\\path with spaces\\aether-project\\backend\\dist\\scripts\\mcp-server.js");
  const [draftResult, setDraftResult] = useState(null);
  const [configModalConn, setConfigModalConn] = useState(null);
  const [pairLookupCode, setPairLookupCode] = useState(initialPairCode || "");
  const [pairDetail, setPairDetail] = useState(null);
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [busy, setBusy] = useState(false);

  // Task Context state
  const [newTaskConnId, setNewTaskConnId] = useState("");
  const [newTaskText, setNewTaskText] = useState("");
  const [newTaskHints, setNewTaskHints] = useState("");
  const [newTaskScope, setNewTaskScope] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState(initialTaskId || "");
  const [taskDetail, setTaskDetail] = useState(null);
  const [editTaskText, setEditTaskText] = useState("");
  const [editTaskScope, setEditTaskScope] = useState("requirements_and_code");
  const [excludedKeys, setExcludedKeys] = useState([]);
  const [vsSessionKey, setVsSessionKey] = useState("");

  const loadAll = useCallback(async () => {
    try {
      const [connRes, taskRes, actRes] = await Promise.all([
        apiRequest(`${base}/connections`),
        apiRequest(`${base}/tasks`),
        apiRequest(`${base}/activity`)
      ]);
      const conns = connRes.data?.connections || [];
      setConnections(conns);
      setPendingPairings(connRes.data?.pendingPairings || []);
      setTasks(taskRes.data || []);
      setActivity(actRes.data || { sessions: [], audits: [] });
      if (!newTaskConnId) {
        const firstActive = conns.find((c) => c.status === "active");
        if (firstActive) setNewTaskConnId(firstActive.id);
      }
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [base, newTaskConnId]);

  const loadTaskDetail = useCallback(async (taskId) => {
    if (!taskId) { setTaskDetail(null); return; }
    try {
      const res = await apiRequest(`${base}/tasks/${encodeURIComponent(taskId)}`);
      setTaskDetail(res.data);
      setEditTaskText(res.data.task?.task || "");
      setEditTaskScope(res.data.task?.scope || "requirements_and_code");
      setExcludedKeys(res.data.task?.excludedKeys || []);
      setVsSessionKey(res.data.task?.associatedVsCodeSessionId || "");
    } catch (err) {
      setTaskDetail(null);
      toast.error("Could not load task preview", err.message);
    }
  }, [base, toast]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void loadAll(); });
    return () => window.cancelAnimationFrame(frame);
  }, [loadAll, refreshSignal]);

  useEffect(() => {
    if (selectedTaskId) {
      const frame = window.requestAnimationFrame(() => { void loadTaskDetail(selectedTaskId); });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [selectedTaskId, loadTaskDetail]);

  useEffect(() => {
    if (!initialPairCode) return;
    const frame = window.requestAnimationFrame(() => {
      setSubTab("connections");
      setPairLookupCode(initialPairCode);
      apiRequest(`${base}/pair/${encodeURIComponent(initialPairCode)}`)
        .then((res) => setPairDetail(res.data))
        .catch(() => setPairDetail(null));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [initialPairCode, base]);

  function copy(text, label = "Copied") {
    navigator.clipboard?.writeText(text)
      .then(() => toast.success(label))
      .catch(() => toast.warning("Copy manually", "Clipboard permission unavailable."));
  }

  async function generateSetup(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await apiRequest(`${base}/connections`, {
        method: "POST",
        body: JSON.stringify({ name: agentName.trim(), clientType, scope: agentScope })
      });
      setDraftResult(res.data);
      toast.info("Setup generated", "Run the pairing command locally, then confirm the code here. Copying JSON alone does not connect.");
    } catch (err) {
      toast.error("Could not prepare agent setup", err.message);
    } finally { setBusy(false); }
  }

  async function lookupPairing(code) {
    const clean = (code || pairLookupCode).trim().toUpperCase();
    if (!clean) return;
    setBusy(true);
    try {
      const res = await apiRequest(`${base}/pair/${encodeURIComponent(clean)}`);
      setPairDetail(res.data);
    } catch (err) {
      setPairDetail(null);
      toast.error("Pairing code not found", err.message);
    } finally { setBusy(false); }
  }

  async function confirmPairing(userCode, decision, scopeOverride) {
    setBusy(true);
    try {
      await apiRequest(`${base}/pair/${encodeURIComponent(userCode)}/confirm`, {
        method: "POST",
        body: JSON.stringify({ decision, ...(scopeOverride ? { scope: scopeOverride } : {}) })
      });
      toast.success(
        decision === "approve" ? "Pairing approved" : "Pairing rejected",
        decision === "approve" ? "Your local pairing command will now save the credential in your OS credential store." : ""
      );
      setPairDetail(null);
      setPairLookupCode("");
      await loadAll();
    } catch (err) {
      toast.error("Could not update pairing", err.message);
    } finally { setBusy(false); }
  }

  async function confirmRevoke() {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await apiRequest(`${base}/connections/${revokeTarget.id}`, {
        method: "DELETE",
        body: JSON.stringify({ reason: "Revoked from Aether Integrations" })
      });
      toast.success("Agent revoked", "All subsequent reads and pending approvals for this connection are denied immediately.");
      setRevokeTarget(null);
      if (taskDetail?.task?.connectionId === revokeTarget.id) await loadTaskDetail(selectedTaskId);
      await loadAll();
    } catch (err) {
      toast.error("Revoke failed", err.message);
    } finally { setBusy(false); }
  }

  async function prepareWebTask(event) {
    event.preventDefault();
    if (!newTaskConnId || !newTaskText.trim()) return;
    setBusy(true);
    try {
      const hints = newTaskHints.split(/[,\s]+/).map((h) => h.trim()).filter(Boolean);
      const res = await apiRequest(`${base}/tasks`, {
        method: "POST",
        body: JSON.stringify({
          connectionId: newTaskConnId,
          task: newTaskText.trim(),
          requirementHints: hints,
          ...(newTaskScope ? { scope: newTaskScope } : {})
        })
      });
      const tid = res.data?.task?.taskId;
      toast.success("Preview prepared", "Review the exact items below before approving disclosure.");
      setNewTaskText("");
      setNewTaskHints("");
      await loadAll();
      if (tid) {
        setSelectedTaskId(tid);
        onSelectTaskUrl?.(tid);
      }
    } catch (err) {
      toast.error("Could not prepare preview", err.message);
    } finally { setBusy(false); }
  }

  function toggleExcluded(key) {
    setExcludedKeys((cur) => cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]);
  }

  async function rebuildPreview() {
    if (!taskDetail?.task) return;
    setBusy(true);
    try {
      await apiRequest(`${base}/tasks/${encodeURIComponent(taskDetail.task.taskId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          task: editTaskText.trim(),
          scope: editTaskScope,
          excludedKeys
        })
      });
      toast.success("New preview version built", "Review the updated selection before approving.");
      await loadAll();
      await loadTaskDetail(taskDetail.task.taskId);
    } catch (err) {
      toast.error("Rebuild failed", err.message);
    } finally { setBusy(false); }
  }

  async function approveTask() {
    if (!taskDetail?.task) return;
    setBusy(true);
    try {
      await apiRequest(`${base}/tasks/${encodeURIComponent(taskDetail.task.taskId)}/approve`, {
        method: "POST",
        body: JSON.stringify({ expectedReviewVersion: taskDetail.task.reviewVersion || 1 })
      });
      toast.success("Context snapshot approved", "Copy the short task instruction for your agent.");
      await loadAll();
      await loadTaskDetail(taskDetail.task.taskId);
    } catch (err) {
      toast.error("Approval failed", err.message);
    } finally { setBusy(false); }
  }

  async function closeTask(action) {
    if (!taskDetail?.task) return;
    setBusy(true);
    try {
      await apiRequest(`${base}/tasks/${encodeURIComponent(taskDetail.task.taskId)}/${action}`, {
        method: "POST",
        body: JSON.stringify({ reason: `${action} by reviewer` })
      });
      toast.info(`Task ${action === "reject" ? "rejected" : "cancelled"}`);
      await loadAll();
      await loadTaskDetail(taskDetail.task.taskId);
    } catch (err) {
      toast.error(`Could not ${action}`, err.message);
    } finally { setBusy(false); }
  }

  async function linkVsCode() {
    if (!taskDetail?.task || !vsSessionKey) return;
    setBusy(true);
    try {
      await apiRequest(`${base}/tasks/${encodeURIComponent(taskDetail.task.taskId)}/link-vscode`, {
        method: "POST",
        body: JSON.stringify({ sessionKey: vsSessionKey })
      });
      toast.success("Linked VS Code session", "Recorded explicitly as context association — does not infer AI authorship.");
      await loadTaskDetail(taskDetail.task.taskId);
    } catch (err) {
      toast.error("Could not associate session", err.message);
    } finally { setBusy(false); }
  }

  const pendingTaskCount = useMemo(() => tasks.filter((t) => t.status === "pending_review").length, [tasks]);
  const activeConns = useMemo(() => connections.filter((c) => c.status === "active"), [connections]);
  const snap = taskDetail?.snapshot;

  if (loading) return <LoadingSkeleton rows={3} />;
  if (error) return <ErrorState message={error} onRetry={loadAll} />;

  return (
    <section className="panel" id="ai-agents">
      <div className="panel-head">
        <div>
          <h2><Icon name="spark" size={18} /> AI Agents (Local MCP)</h2>
          <p className="muted small-text">
            Connect Antigravity, Cursor, or Claude Code over local stdio. Every task context requires human preview and approval before disclosure.
          </p>
        </div>
        <div className="view-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadAll}><Icon name="refresh" size={14} /> Refresh</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setSubTab("connections"); setWizardOpen((v) => !v); }}>
            <Icon name="plus" size={14} /> Add AI Agent
          </button>
        </div>
      </div>

      <div className="guide-inline" style={{ marginBottom: 14 }}>
        <Icon name="shield" size={16} />
        <p>
          <b>Disclosure boundary:</b> Aether approval controls what context Aether discloses through MCP. It cannot force an external editor or coding agent to call MCP, follow instructions, or stop local edits.
        </p>
      </div>

      <div className="tab-strip" style={{ marginBottom: 16 }}>
        <button type="button" className={`tab-btn ${subTab === "connections" ? "active" : ""}`} onClick={() => setSubTab("connections")}>
          Connections <span className="tab-count">{connections.length}</span>
        </button>
        <button type="button" className={`tab-btn ${subTab === "tasks" ? "active" : ""}`} onClick={() => setSubTab("tasks")}>
          Task Context {pendingTaskCount > 0 && <span className="tab-count">{pendingTaskCount} pending</span>}
        </button>
        <button type="button" className={`tab-btn ${subTab === "activity" ? "active" : ""}`} onClick={() => setSubTab("activity")}>
          Activity <span className="tab-count">{activity.audits.length}</span>
        </button>
      </div>

      {/* ============================ CONNECTIONS TAB ============================ */}
      {subTab === "connections" && (
        <div className="view-stack">
          {(pendingPairings.length > 0 || pairDetail) && (
            <div className="alert-strip" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
              <strong>Pending pairing confirmation</strong>
              {pairDetail && (
                <div className="panel" style={{ padding: 12 }}>
                  <p>
                    Verify code <code>{pairDetail.userCode}</code> for <b>{pairDetail.name}</b> ({pairDetail.clientType}) ·
                    Scope: <b>{pairDetail.scope.replaceAll("_", " ")}</b>
                    {pairDetail.repository ? <> · Repo: <code>{pairDetail.repository}</code> ({pairDetail.branch})</> : " · No repository"}
                  </p>
                  <div className="view-actions" style={{ marginTop: 8 }}>
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => confirmPairing(pairDetail.userCode, "approve")}>Approve pairing</button>
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => confirmPairing(pairDetail.userCode, "approve", "requirements_only")}>Approve requirements-only</button>
                    <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => confirmPairing(pairDetail.userCode, "reject")}>Reject</button>
                  </div>
                </div>
              )}
              {pendingPairings.filter((p) => p.userCode !== pairDetail?.userCode).map((p) => (
                <div key={p.userCode} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <span><code>{p.userCode}</code> · <b>{p.name}</b> ({p.clientType}) · {p.scope.replaceAll("_", " ")}</span>
                  <div className="view-actions">
                    <button type="button" className="btn btn-primary btn-xs" disabled={busy} onClick={() => confirmPairing(p.userCode, "approve")}>Approve</button>
                    <button type="button" className="btn btn-danger btn-xs" disabled={busy} onClick={() => confirmPairing(p.userCode, "reject")}>Reject</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {wizardOpen && (
            <div className="panel" style={{ border: "1px solid var(--accent, #1c7774)" }}>
              <div className="panel-head">
                <h3>Connect an AI Coding Agent</h3>
                <button type="button" className="icon-btn" onClick={() => setWizardOpen(false)} aria-label="Close wizard"><Icon name="close" size={16} /></button>
              </div>
              <form className="form-grid" onSubmit={generateSetup}>
                <div className="two-col">
                  <label className="field"><span>Connection name</span><input className="input" required maxLength={80} value={agentName} onChange={(e) => setAgentName(e.target.value)} /></label>
                  <label className="field">
                    <span>MCP client</span>
                    <select className="select" value={clientType} onChange={(e) => setClientType(e.target.value)}>
                      <option value="antigravity">Antigravity (Primary)</option>
                      <option value="cursor">Cursor</option>
                      <option value="claude_code">Claude Code</option>
                      <option value="other">Other MCP stdio client</option>
                    </select>
                  </label>
                </div>
                <div className="two-col">
                  <label className="field">
                    <span>Disclosure scope</span>
                    <select className="select" value={agentScope} onChange={(e) => setAgentScope(e.target.value)}>
                      <option value="requirements_and_code">Requirements &amp; analyzed code references</option>
                      <option value="requirements_only">Requirements &amp; documents only (no code refs)</option>
                    </select>
                  </label>
                  <label className="field">
                    <span>Your local compiled entry-point path (editable)</span>
                    <input className="input" value={entryPath} onChange={(e) => setEntryPath(e.target.value)} />
                  </label>
                </div>
                <small className="muted">The browser cannot detect your local folder path. Replace the path above with your actual compiled <code>backend\dist\scripts\mcp-server.js</code> path.</small>
                <div className="view-actions">
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Generate setup &amp; pairing command</button>
                </div>
              </form>

              {draftResult && (
                <div className="view-stack" style={{ marginTop: 14 }}>
                  <div className="badge badge-info">Configuration generated (not connected yet)</div>
                  <p className="small-text">
                    <b>Step 1 — Build &amp; pair locally in PowerShell</b> (run inside <code>backend</code>; zero secrets in arguments):
                  </p>
                  <div className="cmd-copy-row">
                    <code>{`npm run build; ${draftResult.pairingCommand}`}</code>
                    <button type="button" className="btn btn-secondary btn-xs" onClick={() => copy(`npm run build; ${draftResult.pairingCommand}`, "Command copied")}>Copy</button>
                  </div>
                  <p className="small-text">
                    <b>Step 2 — Confirm the printed code above</b>, then merge this secret-free server entry into your client config (it references only <code>AETHER_MCP_PROFILE</code>; the credential stays in your OS credential store):
                  </p>
                  <pre className="doc-preview-text" style={{ maxHeight: 220 }}>{buildClientSnippet(draftResult.clientType, draftResult.profileName, entryPath, API_URL)}</pre>
                  <div className="view-actions">
                    <button type="button" className="btn btn-secondary btn-xs" onClick={() => copy(buildClientSnippet(draftResult.clientType, draftResult.profileName, entryPath, API_URL), "Secret-free JSON copied")}>
                      <Icon name="copy" size={13} /> Copy secret-free JSON
                    </button>
                    <small className="muted">Copying JSON does not prove connectivity — make a first tool call to verify.</small>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="toolbar-row">
            <input className="input" placeholder="Have a pairing code? e.g. AETH-XXXX-XXXX" value={pairLookupCode} onChange={(e) => setPairLookupCode(e.target.value)} aria-label="Pairing verification code" />
            <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !pairLookupCode.trim()} onClick={() => lookupPairing()}>Verify code</button>
          </div>

          {connections.length === 0 ? (
            <EmptyState icon="plug" title="No AI agents paired yet" description="Click Add AI Agent to generate a local pairing command and secret-free MCP config." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Connection</th>
                    <th>Client &amp; Profile</th>
                    <th>Scope</th>
                    <th>State</th>
                    <th>Last Tool Call</th>
                    <th style={{ textAlign: "right" }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {connections.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <strong>{c.name}</strong>
                        <small className="muted" style={{ display: "block" }}>{c.tokenPrefix} · expires {new Date(c.expiresAt).toLocaleDateString()}</small>
                      </td>
                      <td>
                        <span>{c.clientType}</span>
                        <small className="muted" style={{ display: "block" }}><code>{c.profileName}</code></small>
                      </td>
                      <td className="small-text">
                        {c.scope.replaceAll("_", " ")}
                        {c.repository && <small className="muted" style={{ display: "block" }}>{c.repository} ({c.branch})</small>}
                      </td>
                      <td><span className={`badge badge-${STATUS_BADGE[c.displayState] || "neutral"}`}>{c.displayState}</span></td>
                      <td className="small-text muted">{c.lastSuccessfulToolAt ? new Date(c.lastSuccessfulToolAt).toLocaleString() : "No calls yet"}</td>
                      <td style={{ textAlign: "right" }}>
                        <div className="row-actions" style={{ justifyContent: "flex-end" }}>
                          <button type="button" className="btn btn-secondary btn-xs" onClick={() => setConfigModalConn(c)}>Config</button>
                          {c.status === "active" && (
                            <button type="button" className="btn btn-danger btn-xs" onClick={() => setRevokeTarget(c)}>Revoke</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ============================ TASK CONTEXT TAB ============================ */}
      {subTab === "tasks" && (
        <div className="view-stack">
          <form className="panel form-grid" onSubmit={prepareWebTask}>
            <h3>Prepare Task Context</h3>
            <p className="muted small-text">Build a preview for a connected agent. Only approved requirements, constraints, excerpts, and accepted trace links are included.</p>
            <div className="two-col">
              <label className="field">
                <span>Recipient agent connection</span>
                <select className="select" required value={newTaskConnId} onChange={(e) => setNewTaskConnId(e.target.value)}>
                  <option value="">Select active connection…</option>
                  {activeConns.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.clientType} · {c.scope.replaceAll("_", " ")})</option>)}
                </select>
              </label>
              <label className="field">
                <span>Scope override (optional)</span>
                <select className="select" value={newTaskScope} onChange={(e) => setNewTaskScope(e.target.value)}>
                  <option value="">Use connection default</option>
                  <option value="requirements_only">Requirements &amp; documents only</option>
                </select>
              </label>
            </div>
            <label className="field"><span>Task description</span><input className="input" required minLength={3} maxLength={1000} placeholder="e.g. Add checkout stock validation" value={newTaskText} onChange={(e) => setNewTaskText(e.target.value)} /></label>
            <label className="field"><span>Requirement ID hints (optional, comma-separated)</span><input className="input" placeholder="e.g. REQ-004, REQ-012" value={newTaskHints} onChange={(e) => setNewTaskHints(e.target.value)} /></label>
            <div>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !activeConns.length}>Prepare preview</button>
              {!activeConns.length && <small className="muted" style={{ marginLeft: 8 }}>Pair an active agent connection first.</small>}
            </div>
          </form>

          {tasks.length === 0 ? (
            <EmptyState icon="doc" title="No task context requests yet" description="Ask your MCP agent to request task context, or click Prepare preview above." />
          ) : (
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Task</th>
                    <th>Recipient</th>
                    <th>Source</th>
                    <th>Status</th>
                    <th>Version</th>
                    <th>Retrievals</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t) => (
                    <tr key={t.taskId} className="clickable-row" onClick={() => { setSelectedTaskId(t.taskId); onSelectTaskUrl?.(t.taskId); }}>
                      <td>
                        <strong>{t.task}</strong>
                        <small className="muted" style={{ display: "block" }}><code>{t.taskId}</code></small>
                      </td>
                      <td className="small-text">{t.connectionName}</td>
                      <td className="small-text muted">{t.initiatedBy}</td>
                      <td><span className={`badge badge-${STATUS_BADGE[t.status] || "neutral"}`}>{t.status.replaceAll("_", " ")}</span></td>
                      <td className="small-text muted">v{t.reviewVersion}</td>
                      <td className="small-text muted">{t.retrievalCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {taskDetail?.task && (
            <div className="panel" style={{ border: "1px solid var(--accent, #1c7774)" }}>
              <div className="panel-head">
                <div>
                  <h3>Preview: <code>{taskDetail.task.taskId}</code></h3>
                  <small className="muted">
                    Recipient: <b>{taskDetail.connection?.name || "Unknown"}</b> ·
                    Review v{taskDetail.task.reviewVersion} ·
                    Expires {new Date(taskDetail.task.expiresAt).toLocaleString()}
                  </small>
                </div>
                <div className="view-actions">
                  <span className={`badge badge-${STATUS_BADGE[taskDetail.task.status] || "neutral"}`}>{taskDetail.task.status.replaceAll("_", " ")}</span>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => copy(taskDetail.reviewUrl, "Review link copied")}>Copy link</button>
                </div>
              </div>

              {taskDetail.task.status === "approved" && (
                <div className="alert-strip" style={{ marginBottom: 12 }}>
                  <span>Approved! Paste this instruction into your agent: <code>Fetch approved Aether context for taskId &quot;{taskDetail.task.taskId}&quot; using aether_get_task_context.</code></span>
                  <button type="button" className="btn btn-secondary btn-xs" onClick={() => copy(`Fetch approved Aether context for taskId "${taskDetail.task.taskId}" using aether_get_task_context, summarize the requirement IDs and constraints, and wait for clarification if evidence is missing.`, "Agent prompt copied")}>
                    Copy prompt
                  </button>
                </div>
              )}

              {(snap?.warnings || []).map((w, idx) => (
                <p key={idx} className="small-text" style={{ color: "var(--warning, #b45309)", margin: "4px 0" }}>⚠ {w}</p>
              ))}
              {(snap?.omissions || []).map((o, idx) => (
                <p key={idx} className="small-text muted" style={{ margin: "4px 0" }}>ℹ {o}</p>
              ))}

              <div className="metrics-grid metrics-compact" style={{ margin: "12px 0" }}>
                <div className="metric-card"><span className="metric-label">Repository / Branch</span><strong style={{ fontSize: 13 }}>{snap?.repository || "None"}</strong><small>{snap?.branch || "Requirements only"}</small></div>
                <div className="metric-card"><span className="metric-label">Analyzed Commit</span><strong style={{ fontSize: 13 }}><code>{snap?.analyzedCommitSha?.slice(0, 8) || "N/A"}</code></strong><small>{snap?.graphStatus || ""}</small></div>
                <div className="metric-card"><span className="metric-label">Requirements / Rules</span><strong>{snap?.requirements?.length || 0} / {snap?.architectureRules?.length || 0}</strong><small>{snap?.baselineRef ? `Baseline: ${snap.baselineRef.name}` : "No baseline"}</small></div>
                <div className="metric-card"><span className="metric-label">Excerpts / Traces</span><strong>{snap?.documentEvidence?.length || 0} / {snap?.traceLinks?.length || 0}</strong><small>{snap?.codeFiles?.length || 0} files · {snap?.codeSymbols?.length || 0} symbols</small></div>
              </div>

              <div className="form-grid" style={{ marginBottom: 14 }}>
                <div className="two-col">
                  <label className="field"><span>Task description (editing builds a new version)</span><input className="input" value={editTaskText} onChange={(e) => setEditTaskText(e.target.value)} /></label>
                  <label className="field">
                    <span>Scope</span>
                    <select className="select" value={editTaskScope} onChange={(e) => setEditTaskScope(e.target.value)}>
                      <option value="requirements_and_code">Requirements &amp; code refs</option>
                      <option value="requirements_only">Requirements only</option>
                    </select>
                  </label>
                </div>
                <div className="view-actions">
                  {!["revoked", "expired", "cancelled"].includes(taskDetail.task.status) && (
                    <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={rebuildPreview}>
                      Rebuild preview ({excludedKeys.length} excluded)
                    </button>
                  )}
                  {taskDetail.task.status === "pending_review" && (
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={approveTask}>
                      Approve v{taskDetail.task.reviewVersion} for disclosure
                    </button>
                  )}
                  {["pending_review", "approved", "stale"].includes(taskDetail.task.status) && (
                    <>
                      <button type="button" className="btn btn-danger btn-sm" disabled={busy} onClick={() => closeTask("reject")}>Reject</button>
                      <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => closeTask("cancel")}>Cancel</button>
                    </>
                  )}
                </div>
              </div>

              {snap && (
                <div className="view-stack">
                  <div>
                    <h4>Approved Requirements ({snap.requirements?.length || 0})</h4>
                    {(snap.requirements || []).length === 0 ? <p className="muted small-text">None included.</p> : (
                      <ul className="criteria-list">
                        {snap.requirements.map((r) => (
                          <li key={r.key} className="criteria-row">
                            <input type="checkbox" checked={!excludedKeys.includes(r.key)} onChange={() => toggleExcluded(r.key)} aria-label={`Include ${r.requirementId}`} />
                            <div className="criteria-copy">
                              <span><b>{r.requirementId}</b> (v{r.version}) — {r.description}</span>
                              <small className="muted">{r.category} · {r.approvedAcceptanceCriteria?.length || 0} approved criterion/criteria · {r.source?.documentName || "Manual"}</small>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <h4>Document Evidence Excerpts ({snap.documentEvidence?.length || 0})</h4>
                    {(snap.documentEvidence || []).length === 0 ? <p className="muted small-text">None included.</p> : (
                      <ul className="criteria-list">
                        {snap.documentEvidence.map((ex) => (
                          <li key={ex.key} className="criteria-row">
                            <input type="checkbox" checked={!excludedKeys.includes(ex.key)} onChange={() => toggleExcluded(ex.key)} aria-label={`Include excerpt ${ex.documentName}`} />
                            <div className="criteria-copy">
                              <small className="muted"><b>{ex.documentName}</b> v{ex.documentVersion}{ex.pageNumber ? ` · p.${ex.pageNumber}` : ""}{ex.section ? ` · ${ex.section}` : ""}</small>
                              <span className="small-text">{ex.excerpt}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <h4>Accepted Trace Links ({snap.traceLinks?.length || 0}) &amp; Code Refs ({snap.codeFiles?.length || 0} files / {snap.codeSymbols?.length || 0} symbols)</h4>
                    {(snap.traceLinks || []).length === 0 && (snap.codeSymbols || []).length === 0 ? (
                      <p className="muted small-text">No code references included in this snapshot.</p>
                    ) : (
                      <ul className="criteria-list">
                        {(snap.traceLinks || []).map((t) => (
                          <li key={t.key} className="criteria-row">
                            <input type="checkbox" checked={!excludedKeys.includes(t.key)} onChange={() => toggleExcluded(t.key)} aria-label={`Include trace ${t.requirementId}`} />
                            <div className="criteria-copy">
                              <span><b>{t.requirementId}</b> ↔ <code>{t.nodeName}</code> ({t.nodePath}{t.nodeLine ? `:${t.nodeLine}` : ""})</span>
                              <small className="muted">{t.explanation || "Accepted relevance match"}</small>
                            </div>
                          </li>
                        ))}
                        {(snap.codeSymbols || []).slice(0, 15).map((s) => (
                          <li key={s.key} className="criteria-row">
                            <input type="checkbox" checked={!excludedKeys.includes(s.key)} onChange={() => toggleExcluded(s.key)} aria-label={`Include symbol ${s.name}`} />
                            <div className="criteria-copy">
                              <span><code>{s.kind}</code> <b>{s.name}</b> — <code>{s.path}{s.line ? `:${s.line}` : ""}</code></span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {taskDetail.vsCodeSessions?.length > 0 && (
                    <div style={{ borderTop: "1px solid var(--border, #e2e8f0)", paddingTop: 10 }}>
                      <label className="field">
                        <span>Optional: explicitly associate an existing VS Code session (does not imply AI wrote code)</span>
                        <div className="toolbar-row">
                          <select className="select" value={vsSessionKey} onChange={(e) => setVsSessionKey(e.target.value)}>
                            <option value="">None</option>
                            {taskDetail.vsCodeSessions.map((vs) => (
                              <option key={vs.sessionKey} value={vs.sessionKey}>{vs.userName} · {vs.repoFullName || "local"} ({vs.branch || "no branch"})</option>
                            ))}
                          </select>
                          <button type="button" className="btn btn-secondary btn-xs" disabled={busy || !vsSessionKey} onClick={linkVsCode}>Associate</button>
                        </div>
                      </label>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ============================ ACTIVITY TAB ============================ */}
      {subTab === "activity" && (
        <div className="view-stack">
          <p className="muted small-text">
            Retrieval history tracks disclosure only — it does not verify implementation or attribute edited files to an AI agent.
          </p>
          <div>
            <h3>Agent Sessions ({activity.sessions.length})</h3>
            {activity.sessions.length === 0 ? <p className="muted small-text">No MCP sessions recorded yet.</p> : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Connection</th><th>Client</th><th>Status</th><th>Last Activity</th><th>Last Successful Tool</th></tr></thead>
                  <tbody>
                    {activity.sessions.map((s) => (
                      <tr key={s.sessionId}>
                        <td><strong>{s.connectionName}</strong><small className="muted" style={{ display: "block" }}><code>{s.sessionId}</code></small></td>
                        <td className="small-text">{s.clientLabel || s.clientType}</td>
                        <td><span className={`badge badge-${STATUS_BADGE[s.status] || "neutral"}`}>{s.status}</span></td>
                        <td className="small-text muted">{new Date(s.lastActivityAt).toLocaleString()}</td>
                        <td className="small-text muted">{s.lastToolName || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <h3>Tool Retrieval Audit ({activity.audits.length})</h3>
            {activity.audits.length === 0 ? <p className="muted small-text">No tool calls recorded yet.</p> : (
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Time</th><th>Connection</th><th>Tool</th><th>Task</th><th>Outcome</th><th>Released Counts</th><th>Latency</th></tr></thead>
                  <tbody>
                    {activity.audits.map((a) => (
                      <tr key={a.id}>
                        <td className="small-text muted">{new Date(a.createdAt).toLocaleString()}</td>
                        <td className="small-text">{a.connectionName}</td>
                        <td><code>{a.toolName}</code></td>
                        <td className="small-text"><code>{a.taskId || "—"}</code></td>
                        <td><span className={`badge badge-${STATUS_BADGE[a.outcome] || "neutral"}`}>{a.outcome.replaceAll("_", " ")}</span></td>
                        <td className="small-text muted">
                          {a.releasedCounts?.requirements || 0}R · {a.releasedCounts?.rules || 0}C · {a.releasedCounts?.excerpts || 0}D · {a.releasedCounts?.traces || 0}T
                        </td>
                        <td className="small-text muted">{a.latencyMs}ms</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {configModalConn && (
        <div className="modal-backdrop" onClick={() => setConfigModalConn(null)} role="dialog" aria-modal="true" aria-label="Agent client configuration">
          <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h3>Secret-free config: {configModalConn.name}</h3>
                <small className="muted">Profile reference only — credentials remain in your OS credential store.</small>
              </div>
              <button type="button" className="icon-btn" onClick={() => setConfigModalConn(null)} aria-label="Close modal"><Icon name="close" size={16} /></button>
            </div>
            <label className="field" style={{ marginBottom: 10 }}>
              <span>Your local compiled entry-point path</span>
              <input className="input" value={entryPath} onChange={(e) => setEntryPath(e.target.value)} />
            </label>
            <pre className="doc-preview-text">{buildClientSnippet(configModalConn.clientType, configModalConn.profileName, entryPath, API_URL)}</pre>
            <div className="view-actions" style={{ marginTop: 10 }}>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => copy(buildClientSnippet(configModalConn.clientType, configModalConn.profileName, entryPath, API_URL), "JSON copied")}>Copy JSON</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title={`Revoke "${revokeTarget?.name}"?`}
        description="This immediately blocks future MCP reads, invalidates pending approvals, and marks active sessions revoked. Other projects and your VS Code extension are unaffected."
        confirmLabel="Revoke agent"
        danger
        busy={busy}
        onConfirm={confirmRevoke}
        onCancel={() => setRevokeTarget(null)}
      />
    </section>
  );
}
