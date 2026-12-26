"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "../../../components/Icon";
import NotificationBell from "../../../components/NotificationBell";
import ProjectJourney, { buildProjectNotifications } from "../../../components/ProjectJourney";
import CodebaseIntegration from "../../../components/CodebaseIntegration";
import DevActivityPanel from "../../../components/DevActivityPanel";
import { useToast } from "../../../components/ToastProvider";
import { apiRequest, clearToken, getToken } from "../../../lib/api";

function initials(name = "A") {
  return name.split(/\s+/).slice(0, 2).map((word) => word[0]?.toUpperCase()).join("") || "A";
}

export default function ProjectPage() {
  const { projectId } = useParams();
  const router = useRouter();
  const toast = useToast();
  const [project, setProject] = useState(null);
  const [user, setUser] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [requirements, setRequirements] = useState([]);
  const [validation, setValidation] = useState(null);
  const [connection, setConnection] = useState(null);
  const [codebaseStatus, setCodebaseStatus] = useState(null);
  const [selectedIds, setSelectedIds] = useState([]);
  const [file, setFile] = useState(null);
  const [question, setQuestion] = useState("");
  const [ragResult, setRagResult] = useState(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const loadProjectData = useCallback(async () => {
    const [projectResult, documentResult, requirementResult, validationResult, connResult, statusResult] = await Promise.all([
      apiRequest(`/projects/${projectId}`),
      apiRequest(`/projects/${projectId}/documents`),
      apiRequest(`/projects/${projectId}/requirements`),
      apiRequest(`/projects/${projectId}/requirements/validation`).catch(() => null),
      apiRequest(`/github/project/${projectId}`).catch(() => null),
      apiRequest(`/github/codebase/${projectId}/status`).catch(() => null)
    ]);
    setProject(projectResult.data);
    setDocuments(documentResult.data);
    setRequirements(requirementResult.data);
    if (validationResult?.data) setValidation(validationResult.data);
    if (connResult) setConnection(connResult.data);
    if (statusResult?.data) setCodebaseStatus(statusResult.data);
  }, [projectId]);

  useEffect(() => {
    if (!getToken()) { router.replace("/login"); return; }
    const frame = window.requestAnimationFrame(() => {
      Promise.all([apiRequest("/auth/me"), loadProjectData()])
        .then(([userResult]) => setUser(userResult.data))
        .catch((error) => {
          if (error.message.toLowerCase().includes("token") || error.message.includes("Authentication")) {
            clearToken(); router.replace("/login");
          } else {
            setMessage(error.message);
            toast.error("Could not load project", error.message);
          }
        })
        .finally(() => setLoading(false));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [loadProjectData, router, toast]);

  async function uploadDocument(event) {
    event.preventDefault();
    if (!file) return;
    const formElement = event.currentTarget;
    const form = new FormData();
    form.append("file", file);
    setBusy(true);
    setMessage("");
    try {
      const uploaded = await apiRequest(`/projects/${projectId}/documents`, { method: "POST", body: form });
      setFile(null);
      formElement.reset();
      toast.success("Document uploaded", "Preparing search index in the background…");
      setMessage("Document uploaded. Preparing it for search…");
      try {
        const indexed = await apiRequest(`/projects/${projectId}/documents/${uploaded.data._id}/index`, { method: "POST" });
        const msg = `Document uploaded and indexed (${indexed.data.totalChunks} searchable sections).`;
        setMessage(msg);
        toast.success("Search index ready", msg);
      } catch (indexError) {
        const msg = `Document saved, but search indexing failed: ${indexError.message}`;
        setMessage(msg);
        toast.warning("Saved without search index", "Click Index later to enable Document Q&A.");
      }
      await loadProjectData();
    } catch (error) {
      setMessage(error.message);
      toast.error("Upload failed", error.message);
    } finally { setBusy(false); }
  }

  async function extractRequirements() {
    setBusy(true);
    setMessage("AI is analyzing selected documents. This usually takes 1–3 minutes.");
    toast.info("Extracting requirements", "Please wait 1–3 minutes while AI reads your file(s).");
    try {
      const result = await apiRequest(`/projects/${projectId}/requirements/extract`, {
        method: "POST", body: JSON.stringify({ documentIds: selectedIds })
      });
      const msg = `Done! ${result.data.requirements.length} requirements are waiting for your review.`;
      setMessage(msg);
      toast.success("Extraction complete!", msg);
      setSelectedIds([]);
      await loadProjectData();
    } catch (error) {
      setMessage(error.message);
      toast.error("Extraction failed", error.message);
    } finally { setBusy(false); }
  }

  async function reviewRequirement(requirementId, status) {
    setBusy(true);
    setMessage("");
    try {
      await apiRequest(`/projects/${projectId}/requirements/${requirementId}`, {
        method: "PATCH", body: JSON.stringify({ status })
      });
      const msg = status === "accepted" ? "Requirement approved!" : "Requirement rejected.";
      setMessage(msg);
      toast.success(msg);
      await loadProjectData();
    } catch (error) {
      setMessage(error.message);
      toast.error("Could not update requirement", error.message);
    } finally { setBusy(false); }
  }

  async function indexDocument(documentId) {
    setBusy(true);
    setMessage("Preparing document chunks and embeddings…");
    try {
      const result = await apiRequest(`/projects/${projectId}/documents/${documentId}/index`, { method: "POST" });
      const msg = `Document indexed with ${result.data.totalChunks} searchable sections.`;
      setMessage(msg);
      toast.success("Indexed for Q&A", msg);
      await loadProjectData();
    } catch (error) {
      setMessage(error.message);
      toast.error("Indexing failed", error.message);
    } finally { setBusy(false); }
  }

  async function askQuestion(event) {
    event.preventDefault();
    if (!question.trim()) return;
    setBusy(true);
    setMessage("");
    setRagResult(null);
    try {
      const result = await apiRequest(`/projects/${projectId}/rag/ask`, {
        method: "POST", body: JSON.stringify({ question })
      });
      setRagResult(result.data);
    } catch (error) {
      setMessage(error.message);
      toast.error("Q&A request failed", error.message);
    } finally { setBusy(false); }
  }

  async function logout() {
    try { await apiRequest("/auth/logout", { method: "POST" }); }
    finally { clearToken(); router.replace("/login"); }
  }

  function toggleDocument(id) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  const notifications = useMemo(
    () => buildProjectNotifications({ projectId, project, documents, requirements, validation, connection, codebaseStatus }),
    [projectId, project, documents, requirements, validation, connection, codebaseStatus]
  );

  const approvedCount = requirements.filter((item) => item.status === "accepted").length;
  const pendingCount = requirements.filter((item) => item.status === "pending_review").length;
  const rejectedCount = requirements.filter((item) => item.status === "rejected").length;
  const hasIndexedDoc = documents.some((document) => document.activeChunkGeneration);

  if (loading) return <main className="page-center"><div className="loading-card"><span className="loading-dot" />Opening your project…</div></main>;

  return (
    <main className="dashboard-shell">
      <header className="topbar">
        <Link className="brand" href="/dashboard"><span className="brand-mark"><Icon name="spark" /></span>Aether</Link>
        <nav className="topbar-center">
          <Link className="topbar-link" href="/dashboard">All Projects</Link>
          <a className="topbar-link active" href="#project-info">Guide</a>
          <a className="topbar-link" href="#documents">1. Docs</a>
          <Link className="topbar-link" href={`/projects/${projectId}/requirements`}>2. Requirements</Link>
          <a className="topbar-link" href="#codebase">3. GitHub</a>
          <a className="topbar-link" href="#activity">4. Live Activity</a>
        </nav>
        <div className="user-menu">
          <NotificationBell notifications={notifications} storageKey={String(projectId)} />
          <span className="user-name">{user?.name || "Your account"}</span>
          <span className="user-avatar">{initials(user?.name)}</span>
          <button className="button-secondary icon-button" onClick={logout} aria-label="Log out"><Icon name="logout" size={16} /><span className="user-name">Log out</span></button>
        </div>
      </header>

      <section className="dashboard-content">
        <section className="project-overview-grid" id="project-info">
          <article className="workspace-card project-info-card">
            <p className="eyebrow">PROJECT WORKSPACE</p>
            <h1>{project?.name || "Project"}</h1>
            <p>{project?.description || "No project description added yet."}</p>
            <div className="project-info-meta">
              <span className="status-pill pill-ok">{project?.status || "active"}</span>
              <span>Created {project?.createdAt ? new Date(project.createdAt).toLocaleDateString() : "Recently"}</span>
              <span>{documents.length} doc(s) · {requirements.length} req(s)</span>
            </div>
            {project?.clarifications?.length > 0 && (
              <details className="clarification-summary">
                <summary>View project context answers ({project.clarifications.length})</summary>
                {project.clarifications.map((item) => <p key={item.question}><strong>{item.question}</strong><br />{item.answer}</p>)}
              </details>
            )}
          </article>
          <article className="workspace-card graph-placeholder">
            <p className="eyebrow">PHASE 2 SHORTCUT</p>
            <span className="graph-orbit"><Icon name="spark" size={28} /></span>
            <h2>Requirement Workspace</h2>
            <p><b>{approvedCount}</b> approved · <b>{pendingCount}</b> pending · <b>{rejectedCount}</b> rejected. Approve items and sync your graph to Neo4j.</p>
            <Link className="button-teal" href={`/projects/${projectId}/requirements`}>Open Workspace <Icon name="arrow" size={14} /></Link>
          </article>
        </section>

        <ProjectJourney
          projectId={projectId}
          project={project}
          documents={documents}
          requirements={requirements}
          connection={connection}
          codebaseStatus={codebaseStatus}
        />

        {message && <p className="status-message status-banner" role="status">{message}</p>}

        {/* PHASE 1 */}
        <section className="project-section" id="documents">
          <div className="phase-section-label">
            <span className="phase-badge">PHASE 1</span>
            <div>
              <h2>Source Documents &amp; Requirement Extraction</h2>
              <p>Upload your SRS/PRD file, then tick it and click <b>Extract requirements</b>. AI reads your file and puts draft items in Phase 2.</p>
            </div>
          </div>

          <div className="workspace-columns">
            <article className="workspace-card">
              <div className="card-heading"><div><h2>1A. Upload &amp; Select documents</h2><p>PDF, DOCX, TXT, or Markdown up to 10 MB</p></div><span className="feature-icon"><Icon name="upload" size={19} /></span></div>
              <form onSubmit={uploadDocument}>
                <input className="file-input" type="file" accept=".pdf,.docx,.txt,.md" onChange={(event) => setFile(event.target.files?.[0] || null)} required />
                {file && <p className="file-hint">Selected: {file.name}</p>}
                <button className="button-teal" disabled={busy || !file}><Icon name="upload" size={15} />{busy ? "Working…" : "Upload document"}</button>
              </form>
              <div className="card-heading" style={{ marginTop: 22 }}><div><h2>Uploaded files</h2><p>Tick checkbox(es) below before extracting.</p></div><span className="section-count">{documents.length}</span></div>
              {documents.length === 0 ? <div className="empty-state"><span className="feature-icon"><Icon name="file" /></span><h3>No files yet</h3><p>Upload a project SRS/PRD document above to get started.</p></div> : <div className="document-list">
                {documents.map((document) => <div className="document-entry" key={document._id}>
                  <label className={`document-row ${selectedIds.includes(document._id) ? "selected" : ""}`}>
                    <input type="checkbox" checked={selectedIds.includes(document._id)} onChange={() => toggleDocument(document._id)} />
                    <span className="feature-icon"><Icon name="doc" size={17} /></span>
                    <span className="document-row-copy"><strong>{document.originalName}</strong><small>{document.fileType.toUpperCase()} · {Math.max(1, Math.ceil(document.fileSize / 1024))} KB</small></span>
                    {document.activeChunkGeneration ? <span className="indexed-label">Indexed</span> : <button type="button" className="index-button" disabled={busy} title="Only needed for the optional Document Q&A box below" onClick={() => indexDocument(document._id)}>Index</button>}
                  </label>
                </div>)}
              </div>}
              <button className="button-teal button-full" disabled={busy || selectedIds.length === 0} onClick={extractRequirements}><Icon name="spark" size={16} />{busy ? "Please wait…" : `Extract requirements${selectedIds.length ? ` · ${selectedIds.length} selected` : ""}`}</button>
              <p className="file-hint" style={{ marginTop: 8 }}>Tip: <b>Extract requirements</b> works even if the file is not Indexed.</p>
            </article>

            <article className="workspace-card" id="requirements">
              <div className="card-heading">
                <div><h2>Phase 2 Preview · Requirements</h2><p>Use the full workspace for dependency links, graph view, and Neo4j sync.</p></div>
                <span className="feature-icon"><Icon name="check" size={19} /></span>
              </div>
              <div className="req-stats-bar">
                <div><strong>{requirements.length}</strong><small>Total</small></div>
                <div className="stat-ok"><strong>{approvedCount}</strong><small>Approved</small></div>
                <div className="stat-warn"><strong>{pendingCount}</strong><small>Pending</small></div>
                <div><strong>{rejectedCount}</strong><small>Rejected</small></div>
              </div>
              <Link className="button-teal button-full" style={{ marginTop: 0, marginBottom: 12 }} href={`/projects/${projectId}/requirements`}>
                Open Full Requirement Workspace (Recommended) <Icon name="arrow" size={14} />
              </Link>
              {requirements.length === 0 ? <div className="empty-state"><span className="feature-icon"><Icon name="spark" /></span><h3>No requirements yet</h3><p>Tick an uploaded file on the left and click <b>Extract requirements</b>.</p></div> : <div className="requirement-list">
                {requirements.slice(0, 4).map((item) => <article className="requirement-card" key={item._id}>
                  <div className="requirement-heading"><span className="requirement-id">{item.requirementId}</span><span className={`status-pill ${item.status === "accepted" ? "pill-ok" : item.status === "rejected" ? "pill-danger" : "pill-warn"}`}>{item.status.replaceAll("_", " ")}</span></div>
                  <h3>{item.description}</h3>
                  <div className="requirement-meta"><span className="meta-tag">{item.primaryCategory}</span><span className="meta-tag">{item.source?.documentName}</span></div>
                  {item.status === "pending_review" && <div className="review-actions">
                    <button className="button-review-accept" disabled={busy} onClick={() => reviewRequirement(item._id, "accepted")}>Approve</button>
                    <button className="button-review-reject" disabled={busy} onClick={() => reviewRequirement(item._id, "rejected")}>Reject</button>
                  </div>}
                </article>)}
                {requirements.length > 4 && <Link className="text-link" href={`/projects/${projectId}/requirements`}>View all {requirements.length} requirements →</Link>}
              </div>}
            </article>
          </div>
        </section>

        {/* PHASE 1 OPTIONAL RAG */}
        <section className="project-section" id="rag">
          <article className="workspace-card rag-panel">
            <div className="card-heading">
              <div><h2>1B. Optional · Ask your project documents (AI Q&amp;A)</h2><p>Ask questions about your uploaded PDF/SRS and get answers with exact source section citations.</p></div>
              <span className="feature-icon"><Icon name="search" size={19} /></span>
            </div>
            <form className="rag-form" onSubmit={askQuestion}>
              <input value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Example: What payment methods must checkout support?" maxLength={4000} aria-label="Question about project documents" required />
              <button className="button-teal" disabled={busy || !hasIndexedDoc}><Icon name="arrow" size={15} />{busy ? "Thinking…" : "Ask"}</button>
            </form>
            {!hasIndexedDoc && <p className="file-hint" style={{ marginTop: 10 }}>Click <b>Index</b> on an uploaded document above to enable AI Q&amp;A. Works on both local MongoDB (exact cosine search) and MongoDB Atlas (vector search).</p>}
            {ragResult && <div className="rag-answer" aria-live="polite"><p className="eyebrow">ANSWER</p><p className="rag-answer-text">{ragResult.answer}</p>{ragResult.sources?.length > 0 && <div className="rag-sources"><strong>Sources</strong>{ragResult.sources.map((source) => {
              const sourceDocument = documents.find((document) => document._id === source.documentId);
              return <details className="rag-source" key={`${source.documentId}-${source.chunkIndex}`}><summary>Source {source.sourceNumber} · {sourceDocument?.originalName || "Project document"} · section {source.chunkIndex + 1}</summary><p>{source.text}</p></details>;
            })}</div>}</div>}
          </article>
        </section>

        {/* PHASE 3 */}
        <CodebaseIntegration
          projectId={projectId}
          userId={user?.id || ""}
          onConnectionChange={setConnection}
          onStatusChange={setCodebaseStatus}
        />

        {/* PHASE 4 */}
        <DevActivityPanel projectId={projectId} />
      </section>
    </main>
  );
}
