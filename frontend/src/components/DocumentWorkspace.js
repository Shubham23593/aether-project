"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest, getToken } from "../lib/api";
import { useToast } from "./ToastProvider";
import ConfirmDialog from "./ConfirmDialog";
import { EmptyState, ErrorState, LoadingSkeleton } from "./StateViews";
import Icon from "./Icon";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";

export default function DocumentWorkspace({ projectId, onDataChange }) {
  const toast = useToast();
  const fileInput = useRef(null);
  const replaceInput = useRef(null);
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [fileType, setFileType] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [busyDocId, setBusyDocId] = useState("");
  const [extracting, setExtracting] = useState(false);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [replaceTarget, setReplaceTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteImpact, setDeleteImpact] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Q&A state
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [activeConvId, setActiveConvId] = useState("");
  const [messages, setMessages] = useState([]);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set("q", search.trim());
      if (fileType) qs.set("fileType", fileType);
      const [docsRes, convRes] = await Promise.all([
        apiRequest(`/projects/${projectId}/documents?${qs.toString()}`),
        apiRequest(`/projects/${projectId}/rag/conversations`).catch(() => ({ data: [] }))
      ]);
      setDocs(docsRes.data);
      setConversations(convRes.data || []);
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [projectId, search, fileType]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 180);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    setUploading(true);
    let okCount = 0;
    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      try {
        await apiRequest(`/projects/${projectId}/documents`, { method: "POST", body: form });
        okCount++;
      } catch (err) {
        toast.error(`Upload failed: ${file.name}`, err.message);
      }
    }
    if (okCount > 0) {
      toast.success(`Uploaded ${okCount} document${okCount === 1 ? "" : "s"}`);
      onDataChange?.();
    }
    if (fileInput.current) fileInput.current.value = "";
    await load();
    setUploading(false);
  }

  async function handleReplaceFile(file) {
    if (!file || !replaceTarget) return;
    const form = new FormData();
    form.append("file", file);
    setBusyDocId(replaceTarget._id);
    try {
      const res = await apiRequest(`/projects/${projectId}/documents/${replaceTarget._id}/replace`, { method: "POST", body: form });
      toast.success("Document replaced", `Now v${res.data.document.version}. ${res.data.affectedRequirements} requirement(s) marked for review.`);
      await load();
      onDataChange?.();
    } catch (err) {
      toast.error("Replace failed", err.message);
    } finally {
      setBusyDocId("");
      setReplaceTarget(null);
      if (replaceInput.current) replaceInput.current.value = "";
    }
  }

  async function queueProcess(docId, mode) {
    setBusyDocId(docId);
    try {
      if (mode === "index") {
        await apiRequest(`/projects/${projectId}/documents/${docId}/process`, {
          method: "POST",
          body: JSON.stringify({ mode: "index" })
        });
        toast.success("Indexing queued", "Runs in background — you can switch views anytime.");
      } else {
        await apiRequest(`/projects/${projectId}/documents/${docId}/process`, {
          method: "POST",
          body: JSON.stringify({ mode: "extract" })
        });
        toast.success("Extraction queued", "AI runs in background. Results appear in Requirements.");
      }
      await load();
      onDataChange?.();
    } catch (err) {
      toast.error("Could not start processing", err.message);
    } finally { setBusyDocId(""); }
  }

  async function extractSelectedNow() {
    if (!selectedIds.length) return;
    setExtracting(true);
    try {
      const res = await apiRequest(`/projects/${projectId}/requirements/extract`, {
        method: "POST",
        body: JSON.stringify({ documentIds: selectedIds })
      });
      toast.success("Extraction complete", `${res.data.requirements.length} requirement(s) added for review.`);
      setSelectedIds([]);
      onDataChange?.();
      await load();
    } catch (err) {
      toast.error("Extraction failed", err.message);
    } finally { setExtracting(false); }
  }

  async function openPreview(doc) {
    try {
      const res = await apiRequest(`/projects/${projectId}/documents/${doc._id}`);
      setPreviewDoc(res.data);
    } catch (err) {
      toast.error("Could not open preview", err.message);
    }
  }

  async function downloadDoc(doc) {
    try {
      const token = getToken();
      const res = await fetch(`${API_URL}/projects/${projectId}/documents/${doc._id}/download`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error("Download failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = doc.originalName;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error("Download failed", err.message);
    }
  }

  async function requestDelete(doc) {
    setDeleteTarget(doc);
    setDeleteImpact(null);
    try {
      const res = await apiRequest(`/projects/${projectId}/documents/${doc._id}/impact`);
      setDeleteImpact(res.data);
    } catch { /* fallback message */ }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/projects/${projectId}/documents/${deleteTarget._id}?preserveApproved=true`, { method: "DELETE" });
      toast.success("Document deleted", "Approved requirement history was preserved.");
      setSelectedIds((cur) => cur.filter((id) => id !== deleteTarget._id));
      setDeleteTarget(null);
      await load();
      onDataChange?.();
    } catch (err) {
      toast.error("Delete failed", err.message);
    } finally { setDeleting(false); }
  }

  async function askQuestion(event) {
    event.preventDefault();
    const q = question.trim();
    if (!q) return;
    setAsking(true);
    setMessages((prev) => [...prev, { role: "user", content: q, sources: [] }]);
    setQuestion("");
    try {
      const res = await apiRequest(`/projects/${projectId}/rag/ask`, {
        method: "POST",
        body: JSON.stringify({ question: q, ...(activeConvId ? { conversationId: activeConvId } : {}) })
      });
      setActiveConvId(res.data.conversationId || "");
      setMessages((prev) => [...prev, { role: "assistant", content: res.data.answer, sources: res.data.sources || [] }]);
      await load();
    } catch (err) {
      toast.error("Q&A failed", err.message);
      setMessages((prev) => [...prev, { role: "assistant", content: `Error: ${err.message}`, sources: [] }]);
    } finally { setAsking(false); }
  }

  async function clearConv(id) {
    try {
      await apiRequest(`/projects/${projectId}/rag/conversations/${id}`, { method: "DELETE" });
      if (activeConvId === id) { setActiveConvId(""); setMessages([]); }
      await load();
      toast.info("Conversation cleared");
    } catch (err) {
      toast.error("Could not delete conversation", err.message);
    }
  }

  const hasIndexed = docs.some((d) => d.activeChunkGeneration);

  return (
    <div className="view-stack">
      <div className="view-header">
        <div>
          <h1>Documents</h1>
          <p className="view-sub">Upload specifications (PDF, DOCX, TXT, MD), track versions, run background extraction, and ask grounded questions.</p>
        </div>
        <div className="view-actions">
          <button type="button" className="btn btn-primary" disabled={uploading} onClick={() => fileInput.current?.click()}>
            <Icon name="upload" size={15} /> {uploading ? "Uploading…" : "Upload files"}
          </button>
          <input ref={fileInput} type="file" multiple accept=".pdf,.docx,.txt,.md" hidden onChange={(e) => uploadFiles(e.target.files)} />
          <input ref={replaceInput} type="file" accept=".pdf,.docx,.txt,.md" hidden onChange={(e) => handleReplaceFile(e.target.files?.[0])} />
        </div>
      </div>

      <div
        className={`dropzone ${dragOver ? "dropzone-active" : ""}`}
        onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => { e.preventDefault(); setDragOver(false); void uploadFiles(e.dataTransfer.files); }}
        onClick={() => fileInput.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") fileInput.current?.click(); }}
      >
        <Icon name="upload" size={20} />
        <span><strong>Drop PDF, DOCX, TXT, or Markdown files here</strong> or click to browse (max 10 MB each · duplicates detected automatically)</span>
      </div>

      <div className="toolbar-row">
        <input className="input" placeholder="Search documents…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search documents" />
        <select className="select" value={fileType} onChange={(e) => setFileType(e.target.value)} aria-label="Filter file type">
          <option value="">All formats</option>
          <option value="pdf">PDF</option>
          <option value="docx">DOCX</option>
          <option value="txt">TXT</option>
          <option value="md">Markdown</option>
        </select>
        {selectedIds.length > 0 && (
          <button type="button" className="btn btn-primary" disabled={extracting} onClick={extractSelectedNow}>
            <Icon name="spark" size={14} /> {extracting ? "Extracting…" : `Extract selected (${selectedIds.length})`}
          </button>
        )}
      </div>

      {loading ? <LoadingSkeleton rows={4} /> : error ? <ErrorState message={error} onRetry={load} /> : docs.length === 0 ? (
        <EmptyState icon="doc" title="No documents uploaded" description="Upload a PRD, SRS, or technical note to index it for Q&A and extract structured requirements." />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th style={{ width: 38 }}><input type="checkbox" aria-label="Select all" checked={selectedIds.length === docs.length && docs.length > 0} onChange={(e) => setSelectedIds(e.target.checked ? docs.map((d) => d._id) : [])} /></th>
                <th>Document</th>
                <th>Version</th>
                <th>Processing</th>
                <th>Search Index</th>
                <th>Updated</th>
                <th style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((doc) => (
                <tr key={doc._id}>
                  <td>
                    <input type="checkbox" aria-label={`Select ${doc.originalName}`} checked={selectedIds.includes(doc._id)} onChange={() => setSelectedIds((cur) => cur.includes(doc._id) ? cur.filter((id) => id !== doc._id) : [...cur, doc._id])} />
                  </td>
                  <td>
                    <div className="cell-title">
                      <strong>{doc.originalName}</strong>
                      <small className="muted">{doc.fileType.toUpperCase()} · {Math.max(1, Math.ceil(doc.fileSize / 1024))} KB{doc.pageCount ? ` · ${doc.pageCount} pages` : ""}</small>
                    </div>
                  </td>
                  <td><span className="badge badge-neutral">v{doc.version || 1}</span></td>
                  <td>
                    <span className={`badge badge-${doc.processingStatus === "failed" ? "danger" : doc.processingStatus === "completed" ? "success" : doc.processingStatus === "processing" || doc.processingStatus === "queued" ? "info" : "neutral"}`}>
                      {doc.processingStage || doc.processingStatus || "Uploaded"}
                    </span>
                    {doc.processingError && <small className="text-danger block-hint">{doc.processingError}</small>}
                  </td>
                  <td>
                    {doc.activeChunkGeneration ? <span className="badge badge-success">Indexed</span> : <span className="badge badge-neutral">Not indexed</span>}
                  </td>
                  <td className="muted small-text">{doc.updatedAt ? new Date(doc.updatedAt).toLocaleDateString() : "—"}</td>
                  <td>
                    <div className="row-actions">
                      {!doc.activeChunkGeneration && !doc.isScannedPdf && (
                        <button type="button" className="btn btn-secondary btn-xs" disabled={busyDocId === doc._id} onClick={() => queueProcess(doc._id, "index")}>Index</button>
                      )}
                      {!doc.isScannedPdf && (
                        <button type="button" className="btn btn-secondary btn-xs" disabled={busyDocId === doc._id} onClick={() => queueProcess(doc._id, "extract")}>Extract</button>
                      )}
                      <button type="button" className="icon-btn" title="Preview" aria-label="Preview document" onClick={() => openPreview(doc)}><Icon name="eye" size={14} /></button>
                      <button type="button" className="icon-btn" title="Download" aria-label="Download document" onClick={() => downloadDoc(doc)}><Icon name="download" size={14} /></button>
                      <button type="button" className="icon-btn" title="Replace version" aria-label="Replace document" onClick={() => { setReplaceTarget(doc); replaceInput.current?.click(); }}><Icon name="upload" size={14} /></button>
                      <button type="button" className="icon-btn icon-danger" title="Delete" aria-label="Delete document" onClick={() => requestDelete(doc)}><Icon name="trash" size={14} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Grounded Document Q&A Panel */}
      <section className="panel qa-panel">
        <div className="panel-head">
          <div>
            <h2>Ask Your Documents</h2>
            <p className="muted small-text">Answers are grounded strictly in indexed document passages with source citations.</p>
          </div>
          {activeConvId && <button type="button" className="btn btn-secondary btn-xs" onClick={() => { setActiveConvId(""); setMessages([]); }}>New thread</button>}
        </div>

        <div className="qa-layout">
          <aside className="qa-history">
            <div className="qa-history-title">History</div>
            {conversations.length === 0 ? <small className="muted">No saved questions yet.</small> : conversations.map((c) => (
              <div key={c._id} className={`qa-history-item ${activeConvId === c._id ? "active" : ""}`}>
                <button type="button" onClick={() => { setActiveConvId(c._id); setMessages(c.messages || []); }}>{c.title}</button>
                <button type="button" className="icon-btn" aria-label="Delete conversation" onClick={() => clearConv(c._id)}><Icon name="close" size={12} /></button>
              </div>
            ))}
          </aside>

          <div className="qa-chat">
            <div className="qa-messages">
              {messages.length === 0 ? (
                <div className="qa-empty">
                  <p>{hasIndexed ? "Ask a question about your uploaded documents." : "Index a document above first to enable grounded Q&A."}</p>
                  {hasIndexed && (
                    <div className="chip-row">
                      {["What are the main functional requirements?", "What security or login rules are mentioned?", "What payment or checkout rules apply?"].map((prompt) => (
                        <button key={prompt} type="button" className="suggestion-chip" onClick={() => setQuestion(prompt)}>{prompt}</button>
                      ))}
                    </div>
                  )}
                </div>
              ) : messages.map((msg, idx) => (
                <div key={idx} className={`qa-msg qa-${msg.role}`}>
                  <div className="qa-msg-head">
                    <strong>{msg.role === "user" ? "You" : "Aether"}</strong>
                    {msg.role === "assistant" && (
                      <button type="button" className="text-link" onClick={() => { navigator.clipboard?.writeText(msg.content); toast.info("Answer copied"); }}>Copy</button>
                    )}
                  </div>
                  <p className="qa-msg-text">{msg.content}</p>
                  {msg.sources?.length > 0 && (
                    <div className="qa-sources">
                      {msg.sources.map((src) => {
                        const docName = docs.find((d) => d._id === src.documentId)?.originalName || "Document";
                        const locParts = [];
                        if (src.pageNumber) locParts.push(`p. ${src.pageNumber}`);
                        if (src.section) locParts.push(src.section);
                        const locLabel = locParts.length ? locParts.join(" · ") : `chunk ${src.chunkIndex + 1}`;
                        return (
                          <details key={`${src.documentId}-${src.chunkIndex}`}>
                            <summary>Source {src.sourceNumber} · {docName} ({locLabel})</summary>
                            <p>{src.text}</p>
                          </details>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>

            <form className="qa-form" onSubmit={askQuestion}>
              <input className="input" value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="Ask a question grounded in your documents…" disabled={!hasIndexed || asking} maxLength={4000} />
              <button type="submit" className="btn btn-primary" disabled={!hasIndexed || asking || !question.trim()}>
                {asking ? "Thinking…" : "Ask"}
              </button>
            </form>
          </div>
        </div>
      </section>

      {previewDoc && (
        <div className="modal-backdrop" onClick={() => setPreviewDoc(null)} role="dialog" aria-modal="true">
          <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h3>{previewDoc.originalName}</h3>
                <small className="muted">v{previewDoc.version || 1} · {previewDoc.sourceMetadata?.charactersExtracted || 0} characters extracted</small>
              </div>
              <button type="button" className="icon-btn" onClick={() => setPreviewDoc(null)} aria-label="Close preview"><Icon name="close" size={16} /></button>
            </div>
            {previewDoc.previousVersions?.length > 0 && (
              <div className="version-pills">
                {previewDoc.previousVersions.map((pv) => (
                  <span key={pv.version} className="badge badge-neutral">v{pv.version} replaced {new Date(pv.replacedAt).toLocaleDateString()}</span>
                ))}
              </div>
            )}
            <pre className="doc-preview-text">{previewDoc.extractedText || "No text extracted."}</pre>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={`Delete "${deleteTarget?.originalName}"?`}
        description={deleteImpact
          ? `This removes ${deleteImpact.chunksCount} search chunk(s) and ${deleteImpact.totalRequirements - deleteImpact.approvedRequirements} unapproved requirement(s). ${deleteImpact.approvedRequirements} approved requirement(s) will keep their audit history.`
          : "Checking affected records…"}
        confirmLabel="Delete document"
        danger
        busy={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
