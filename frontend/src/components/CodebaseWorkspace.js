"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import CodebaseIntelligence from "./CodebaseIntelligence";
import { EmptyState, LoadingSkeleton } from "./StateViews";
import Icon from "./Icon";

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "files", label: "File Explorer" },
  { id: "graph", label: "Architecture Graph" },
  { id: "symbols", label: "Symbols" },
  { id: "traces", label: "Trace Links" },
  { id: "history", label: "Analysis History" }
];

function buildFileTree(files) {
  const root = { name: "", path: "", children: new Map(), file: null };
  for (const f of files) {
    const parts = f.path.split("/");
    let cur = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const nextPath = parts.slice(0, i + 1).join("/");
      if (!cur.children.has(part)) {
        cur.children.set(part, { name: part, path: nextPath, children: new Map(), file: null });
      }
      cur = cur.children.get(part);
      if (i === parts.length - 1) cur.file = f;
    }
  }
  return root;
}

function TreeNode({ node, expanded, toggle, onSelectFile }) {
  const isDir = !node.file && node.children.size > 0;
  const isOpen = expanded.has(node.path);
  const children = [...node.children.values()].sort((a, b) => {
    const aDir = a.children.size > 0 && !a.file;
    const bDir = b.children.size > 0 && !b.file;
    if (aDir !== bDir) return aDir ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  if (isDir) {
    return (
      <li>
        <button type="button" className="tree-row tree-dir" onClick={() => toggle(node.path)}>
          <Icon name={isOpen ? "chevronDown" : "chevron"} size={13} />
          <Icon name="folder" size={14} />
          <span>{node.name}</span>
        </button>
        {isOpen && <ul className="tree-children">{children.map((c) => <TreeNode key={c.path} node={c} expanded={expanded} toggle={toggle} onSelectFile={onSelectFile} />)}</ul>}
      </li>
    );
  }
  if (!node.file) return null;
  return (
    <li>
      <button type="button" className="tree-row tree-file" onClick={() => onSelectFile(node.file)}>
        <Icon name="file" size={14} />
        <span className="mono">{node.name}</span>
        <small className="muted">{node.file.symbols} sym</small>
      </button>
    </li>
  );
}

export default function CodebaseWorkspace({ projectId, initialTab = "overview", initialSearch = "", onOpenIntegrations }) {
  const toast = useToast();
  const [tab, setTab] = useState(initialTab);
  const [status, setStatus] = useState(null);
  const [filesData, setFilesData] = useState({ files: [] });
  const [symbolsData, setSymbolsData] = useState({ items: [], pagination: { page: 1, totalPages: 1, total: 0 } });
  const [historyData, setHistoryData] = useState({ current: null, runs: [] });
  const [requirements, setRequirements] = useState([]);
  const [fileSearch, setFileSearch] = useState(initialSearch);
  const [symbolSearch, setSymbolSearch] = useState(initialSearch);
  const [symbolKind, setSymbolKind] = useState("");
  const [symbolPage, setSymbolPage] = useState(1);
  const [expanded, setExpanded] = useState(new Set(["src", "backend", "frontend", "app"]));
  const [selectedFile, setSelectedFile] = useState(null);
  const [manualReq, setManualReq] = useState("");
  const [manualNode, setManualNode] = useState("");
  const [loading, setLoading] = useState(true);

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiRequest(`/github/codebase/${projectId}/status`);
      setStatus(res.data);
    } finally { setLoading(false); }
  }, [projectId]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void loadStatus(); });
    return () => window.cancelAnimationFrame(frame);
  }, [loadStatus]);

  useEffect(() => {
    if (tab === "files") {
      apiRequest(`/github/codebase/${projectId}/files?search=${encodeURIComponent(fileSearch)}`).then((r) => setFilesData(r.data)).catch(() => undefined);
    } else if (tab === "symbols" || tab === "traces") {
      apiRequest(`/github/codebase/${projectId}/symbols?search=${encodeURIComponent(symbolSearch)}&kind=${encodeURIComponent(symbolKind)}&page=${symbolPage}&limit=50`).then((r) => setSymbolsData(r.data)).catch(() => undefined);
      if (tab === "traces") {
        apiRequest(`/projects/${projectId}/requirements?status=accepted`).then((r) => setRequirements(r.data || [])).catch(() => undefined);
      }
    } else if (tab === "history") {
      apiRequest(`/github/codebase/${projectId}/history`).then((r) => setHistoryData(r.data)).catch(() => undefined);
    }
  }, [tab, projectId, fileSearch, symbolSearch, symbolKind, symbolPage]);

  const fileTree = useMemo(() => buildFileTree(filesData.files || []), [filesData.files]);

  function toggleDir(p) {
    setExpanded((cur) => {
      const next = new Set(cur);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  }

  async function addManualLink() {
    if (!manualReq || !manualNode) return;
    try {
      await apiRequest(`/github/codebase/${projectId}/traces/manual`, {
        method: "POST",
        body: JSON.stringify({ requirementId: manualReq, nodeId: manualNode })
      });
      toast.success("Manual trace link added");
      setManualReq("");
      setManualNode("");
      await loadStatus();
    } catch (err) {
      toast.error("Could not add link", err.message);
    }
  }

  if (loading) return <LoadingSkeleton rows={4} height={70} />;

  if (!status || status.status === "not_connected") {
    return (
      <div className="view-stack">
        <div className="view-header"><div><h1>Codebase</h1><p className="view-sub">Inspect repository structure, symbols, architecture graph, and requirement trace links.</p></div></div>
        <EmptyState
          icon="github"
          title="No repository connected"
          description="Connect a GitHub repository in Integrations to analyze files, symbols, and code-to-requirement traceability."
          action={<button type="button" className="btn btn-primary" onClick={onOpenIntegrations}>Go to Integrations</button>}
        />
      </div>
    );
  }

  return (
    <div className="view-stack">
      <div className="view-header">
        <div>
          <h1>Codebase</h1>
          <p className="view-sub"><b>{status.repository}</b> · branch <code>{status.branch}</code> · commit <code>{status.commitSha?.slice(0, 8) || "—"}</code></p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={loadStatus}><Icon name="refresh" size={14} /> Refresh</button>
      </div>

      <div className="tab-strip">
        {TABS.map((t) => (
          <button key={t.id} type="button" className={`tab-btn ${tab === t.id ? "active" : ""}`} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      {(tab === "overview" || tab === "graph" || tab === "traces") && (
        <>
          {tab === "traces" && (
            <section className="panel">
              <h3>Add Manual Trace Link</h3>
              <p className="muted small-text">Link any approved requirement directly to an analyzed code symbol.</p>
              <div className="toolbar-row">
                <select className="select" value={manualReq} onChange={(e) => setManualReq(e.target.value)}>
                  <option value="">Select approved requirement…</option>
                  {requirements.map((r) => <option key={r._id} value={r._id}>{r.requirementId} · {r.description.slice(0, 50)}</option>)}
                </select>
                <select className="select" value={manualNode} onChange={(e) => setManualNode(e.target.value)}>
                  <option value="">Select code symbol…</option>
                  {(symbolsData.items || []).map((s) => <option key={s.id} value={s.id}>{s.name} ({s.kind} · {s.path})</option>)}
                </select>
                <button type="button" className="btn btn-primary btn-sm" disabled={!manualReq || !manualNode} onClick={addManualLink}>Add link</button>
              </div>
            </section>
          )}
          <CodebaseIntelligence projectId={projectId} onStatusChange={setStatus} />
        </>
      )}

      {tab === "files" && (
        <div className="explorer-grid">
          <section className="panel">
            <div className="toolbar-row" style={{ marginBottom: 12 }}>
              <input className="input" placeholder="Filter files by path…" value={fileSearch} onChange={(e) => setFileSearch(e.target.value)} />
            </div>
            <ul className="tree-root">
              {[...fileTree.children.values()].map((node) => <TreeNode key={node.path} node={node} expanded={expanded} toggle={toggleDir} onSelectFile={setSelectedFile} />)}
            </ul>
            {filesData.files.length === 0 && <p className="muted small-text">No analyzed files match.</p>}
          </section>
          <section className="panel">
            {!selectedFile ? <p className="muted small-text">Select a file from the explorer to inspect parser status, symbols, and requirement links.</p> : (
              <div className="view-stack">
                <div>
                  <code className="mono">{selectedFile.path}</code>
                  <div className="chip-row" style={{ marginTop: 8 }}>
                    <span className="badge badge-info">{selectedFile.language}</span>
                    <span className={`badge badge-${selectedFile.state === "parsed" ? "success" : "warning"}`}>{selectedFile.state}</span>
                  </div>
                </div>
                <div className="metrics-grid metrics-compact">
                  <div className="metric-card"><span className="metric-label">Symbols</span><strong>{selectedFile.symbols}</strong></div>
                  <div className="metric-card"><span className="metric-label">Imports</span><strong>{selectedFile.imports}</strong></div>
                  <div className="metric-card"><span className="metric-label">Req Links</span><strong>{selectedFile.linkedRequirements}</strong></div>
                </div>
                <small className="muted">Blob SHA: {selectedFile.sha}</small>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === "symbols" && (
        <section className="panel">
          <div className="toolbar-row" style={{ marginBottom: 12 }}>
            <input className="input" placeholder="Search symbol or file path…" value={symbolSearch} onChange={(e) => { setSymbolSearch(e.target.value); setSymbolPage(1); }} />
            <select className="select" value={symbolKind} onChange={(e) => { setSymbolKind(e.target.value); setSymbolPage(1); }}>
              <option value="">All kinds</option>
              {["Class", "Function", "Method", "Component", "APIEndpoint", "DatabaseModel"].map((k) => <option key={k}>{k}</option>)}
            </select>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Name</th><th>Kind</th><th>File</th><th>Line</th><th>Language</th></tr></thead>
              <tbody>
                {symbolsData.items.map((s) => (
                  <tr key={s.id}>
                    <td><strong className="mono">{s.name}</strong></td>
                    <td><span className="badge badge-info">{s.kind}</span></td>
                    <td className="mono small-text muted">{s.path}</td>
                    <td className="small-text muted">{s.line || "—"}</td>
                    <td className="small-text muted">{s.language}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pagination-bar">
            <span className="muted small-text">{symbolsData.pagination.total} total symbols</span>
            <div className="pagination-controls">
              <button type="button" className="btn btn-secondary btn-xs" disabled={symbolPage <= 1} onClick={() => setSymbolPage((p) => p - 1)}>Prev</button>
              <span className="small-text">Page {symbolsData.pagination.page} / {symbolsData.pagination.totalPages}</span>
              <button type="button" className="btn btn-secondary btn-xs" disabled={symbolPage >= symbolsData.pagination.totalPages} onClick={() => setSymbolPage((p) => p + 1)}>Next</button>
            </div>
          </div>
        </section>
      )}

      {tab === "history" && (
        <section className="panel">
          <h3>Analysis Snapshots</h3>
          {historyData.current ? (
            <div className="alert-strip alert-info" style={{ marginBottom: 14 }}>
              <Icon name="check" size={16} />
              <span>Latest commit <code>{historyData.current.commitSha?.slice(0, 8)}</code> · {historyData.current.summary?.parsedFiles || 0} parsed · {historyData.current.summary?.nodes || 0} nodes · {new Date(historyData.current.analysedAt).toLocaleString()}</span>
            </div>
          ) : <p className="muted small-text">No completed snapshots yet.</p>}
          {historyData.runs.length === 0 ? <p className="muted small-text">No background analysis history entries yet.</p> : (
            <ul className="jobs-list">
              {historyData.runs.map((r) => (
                <li key={r.jobId} className="job-row">
                  <div className="job-copy">
                    <strong>{r.stage || r.status}</strong>
                    <small className="muted">{new Date(r.createdAt).toLocaleString()}</small>
                    {r.errorMessage && <small className="text-danger">{r.errorMessage}</small>}
                  </div>
                  <span className={`badge badge-${r.status === "completed" ? "success" : r.status === "failed" ? "danger" : "info"}`}>{r.status}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
