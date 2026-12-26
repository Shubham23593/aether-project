"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import Icon from "./Icon";

export default function GlobalSearchModal({ open, projectId, onClose, onNavigate }) {
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState({ documents: [], requirements: [], files: [], symbols: [], traces: [] });

  useEffect(() => {
    if (!open) return;
    function onKey(event) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiRequest(`/projects/${projectId}/search?q=${encodeURIComponent(trimmed)}`);
        if (active) setResults(res.data);
      } catch {
        // Ignore transient search errors inside command palette.
      } finally {
        if (active) setLoading(false);
      }
    }, 220);
    return () => { active = false; window.clearTimeout(timer); };
  }, [open, projectId, query]);

  if (!open) return null;

  const trimmed = query.trim();
  const hasAny = trimmed.length >= 2 && (
    results.documents.length || results.requirements.length || results.files.length || results.symbols.length || results.traces.length
  );

  function go(view, extra = {}) {
    onNavigate(view, extra);
    onClose();
  }

  return (
    <div className="modal-backdrop modal-top" role="dialog" aria-modal="true" aria-label="Search project" onClick={onClose}>
      <div className="cmd-palette" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-input-row">
          <Icon name="search" size={17} />
          <input
            autoFocus
            value={query}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              if (next.trim().length < 2) {
                setResults({ documents: [], requirements: [], files: [], symbols: [], traces: [] });
              }
            }}
            placeholder="Search documents, requirements, IDs, files, symbols, trace links…"
            aria-label="Global project search"
          />
          <button type="button" className="kbd-chip" onClick={onClose}>ESC</button>
        </div>

        <div className="cmd-results">
          {trimmed.length < 2 ? (
            <div className="cmd-hint">Type at least 2 characters to search across this project.</div>
          ) : loading ? (
            <div className="cmd-hint">Searching…</div>
          ) : !hasAny ? (
            <div className="cmd-hint">No matches found for &ldquo;{trimmed}&rdquo;.</div>
          ) : (
            <>
              {results.requirements.length > 0 && (
                <div className="cmd-group">
                  <div className="cmd-group-label">Requirements</div>
                  {results.requirements.map((req) => (
                    <button key={req.id} type="button" className="cmd-item" onClick={() => go("requirements", { reqId: req.id, search: req.requirementId })}>
                      <span className="req-id-chip">{req.requirementId}</span>
                      <span className="cmd-item-text">{req.title || req.description}</span>
                      <span className={`badge badge-${req.status === "accepted" ? "success" : req.status === "rejected" ? "danger" : "warning"}`}>{req.status.replaceAll("_", " ")}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.documents.length > 0 && (
                <div className="cmd-group">
                  <div className="cmd-group-label">Documents</div>
                  {results.documents.map((doc) => (
                    <button key={doc.id} type="button" className="cmd-item" onClick={() => go("documents")}>
                      <Icon name="doc" size={14} />
                      <span className="cmd-item-text">{doc.name}</span>
                      <span className="badge badge-neutral">v{doc.version}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.files.length > 0 && (
                <div className="cmd-group">
                  <div className="cmd-group-label">Repository Files</div>
                  {results.files.map((file) => (
                    <button key={file.id} type="button" className="cmd-item" onClick={() => go("codebase", { tab: "files", search: file.path })}>
                      <Icon name="file" size={14} />
                      <span className="cmd-item-text mono">{file.path}</span>
                      <span className="badge badge-neutral">{file.language || "File"}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.symbols.length > 0 && (
                <div className="cmd-group">
                  <div className="cmd-group-label">Code Symbols</div>
                  {results.symbols.map((sym) => (
                    <button key={sym.id} type="button" className="cmd-item" onClick={() => go("codebase", { tab: "symbols", search: sym.name })}>
                      <Icon name="code" size={14} />
                      <span className="cmd-item-text"><b>{sym.name}</b> <small className="muted">{sym.path}:{sym.line}</small></span>
                      <span className="badge badge-info">{sym.kind}</span>
                    </button>
                  ))}
                </div>
              )}
              {results.traces.length > 0 && (
                <div className="cmd-group">
                  <div className="cmd-group-label">Trace Links</div>
                  {results.traces.map((t) => (
                    <button key={`${t.requirementId}-${t.nodeId}`} type="button" className="cmd-item" onClick={() => go("codebase", { tab: "traces" })}>
                      <Icon name="link" size={14} />
                      <span className="cmd-item-text"><b>{t.requirementName}</b> ↔ {t.nodeName}</span>
                      <span className="badge badge-neutral">{(t.status || "pending_review").replaceAll("_", " ")}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
