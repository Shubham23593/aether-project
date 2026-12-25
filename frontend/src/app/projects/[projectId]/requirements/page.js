"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import Icon from "../../../../components/Icon";
import NotificationBell from "../../../../components/NotificationBell";
import ProjectJourney, { buildProjectNotifications } from "../../../../components/ProjectJourney";
import RequirementGraph from "../../../../components/RequirementGraph";
import { useToast } from "../../../../components/ToastProvider";
import { apiRequest, clearToken, getToken } from "../../../../lib/api";

const categories = ["Functional Requirements", "Non-Functional Requirements", "Security Requirements", "Performance Requirements", "Scalability Requirements", "Reliability and Availability Requirements", "Usability and Accessibility Requirements", "Compatibility Requirements", "Data and Privacy Requirements", "Compliance Requirements", "Integration Requirements", "Business Requirements"];
const types = ["Functional", "Non-Functional", "Business"];
const priorities = ["Unknown", "Critical", "High", "Medium", "Low"];
const linkTypes = ["depends_on", "related_to", "conflicts_with"];
const blank = { description: "", requirementType: "Functional", primaryCategory: categories[0], priority: "Unknown", tags: [], links: [] };

function Select({ label, value, options, onChange }) {
  return <label>{label}<select value={value} onChange={(event) => onChange(event.target.value)}>
    {options.map((option) => <option key={option} value={option}>{option}</option>)}
  </select></label>;
}

function Editor({ item, items, suggestions = [], busy, onSave, onCancel }) {
  const [form, setForm] = useState(() => ({
    description: item.description, requirementType: item.requirementType, primaryCategory: item.primaryCategory,
    priority: item.priority, tags: item.tags || [],
    links: (item.links || []).map((link) => ({ targetId: String(link.targetId), type: link.type }))
  }));
  const [tags, setTags] = useState(form.tags.join(", "));
  const [target, setTarget] = useState("");
  const [type, setType] = useState("depends_on");
  function change(key, value) { setForm((old) => ({ ...old, [key]: value })); }
  function submit(event) {
    event.preventDefault();
    onSave({ ...form, tags: tags.split(",").map((tag) => tag.trim()).filter(Boolean) });
  }
  return <form className="phase-editor manual-form" onSubmit={submit}>
    <label>Description<textarea required maxLength={2000} rows={4} value={form.description} onChange={(e) => change("description", e.target.value)} /></label>
    <div className="manual-fields">
      <Select label="Type" value={form.requirementType} options={types} onChange={(v) => change("requirementType", v)} />
      <Select label="Category" value={form.primaryCategory} options={categories} onChange={(v) => change("primaryCategory", v)} />
      <Select label="Priority" value={form.priority} options={priorities} onChange={(v) => change("priority", v)} />
      <label>Tags (comma separated)<input value={tags} onChange={(e) => setTags(e.target.value)} /></label>
    </div>
    {item._id && <fieldset><legend>Relationships (connect requirements)</legend>
      <p className="file-hint">Use <code>depends_on</code> if this feature cannot work without another requirement.</p>
      {suggestions.filter((s) => !form.links.some((l) => l.targetId === s.targetId && l.type === s.type)).map((s) =>
        <div className="phase-link-row" key={`${s.type}-${s.targetId}`}>
          <span>Suggested <b>{s.type}</b> · {items.find((r) => r._id === s.targetId)?.requirementId}</span>
          <button type="button" className="button-secondary" onClick={() => change("links", [...form.links, s])}>Add suggestion</button>
        </div>)}
      {form.links.map((link, index) => <div className="phase-link-row" key={`${link.type}-${link.targetId}`}>
        <span><b>{link.type}</b> · {items.find((r) => r._id === link.targetId)?.requirementId || link.targetId}</span>
        <button type="button" className="button-secondary" onClick={() => change("links", form.links.filter((_, i) => i !== index))}>Remove</button>
      </div>)}
      <div className="phase-link-row">
        <select aria-label="Relationship type" value={type} onChange={(e) => setType(e.target.value)}>
          {linkTypes.map((t) => <option key={t}>{t}</option>)}
        </select>
        <select aria-label="Target requirement" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Select target requirement</option>
          {items.filter((r) => r._id !== item._id && r.status !== "rejected").map((r) => <option key={r._id} value={r._id}>{r.requirementId} · {r.description.slice(0, 60)}</option>)}
        </select>
        <button type="button" className="button-secondary" disabled={!target || form.links.some((l) => l.targetId === target && l.type === type)}
          onClick={() => { change("links", [...form.links, { targetId: target, type }]); setTarget(""); }}>Add link</button>
      </div>
    </fieldset>}
    <div className="review-actions"><button className="button-teal" disabled={busy}>Save changes</button><button type="button" className="button-secondary" onClick={onCancel}>Cancel</button></div>
    {item._id && <p className="file-hint">Note: saving changes resets this requirement back to pending review.</p>}
  </form>;
}

export default function RequirementsPage() {
  const { projectId } = useParams();
  const router = useRouter();
  const toast = useToast();
  const [project, setProject] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [connection, setConnection] = useState(null);
  const [codebaseStatus, setCodebaseStatus] = useState(null);
  const [items, setItems] = useState([]);
  const [validation, setValidation] = useState({ requirements: [], areasToReview: [] });
  const [graph, setGraph] = useState({ nodes: [], edges: [] });
  const [tab, setTab] = useState("review");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState(null);
  const [history, setHistory] = useState(null);
  const [creating, setCreating] = useState(false);
  const [highlightedId, setHighlightedId] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const base = `/projects/${projectId}/requirements`;

  const load = useCallback(async () => {
    const [list, checks, network, proj, docs, conn, codeStatus] = await Promise.all([
      apiRequest(base),
      apiRequest(`${base}/validation`),
      apiRequest(`${base}/graph`),
      apiRequest(`/projects/${projectId}`),
      apiRequest(`/projects/${projectId}/documents`),
      apiRequest(`/github/project/${projectId}`).catch(() => null),
      apiRequest(`/github/codebase/${projectId}/status`).catch(() => null)
    ]);
    setItems(list.data); setValidation(checks.data); setGraph(network.data);
    setProject(proj.data); setDocuments(docs.data);
    if (conn) setConnection(conn.data);
    if (codeStatus?.data) setCodebaseStatus(codeStatus.data);
  }, [base, projectId]);

  useEffect(() => {
    if (!getToken()) { router.replace("/login"); return; }
    const frame = window.requestAnimationFrame(() => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("tab") === "graph") setTab("graph");
      load().catch((e) => {
        setError(e.message);
        if (/token|authentication/i.test(e.message)) { clearToken(); router.replace("/login"); }
      }).finally(() => setLoading(false));
    });
    return () => window.cancelAnimationFrame(frame);
  }, [load, router]);

  async function run(action, success, hint) {
    setBusy(true); setError(""); setMessage("");
    try {
      await action();
      await load();
      setMessage(success);
      toast.success(success, hint);
    } catch (e) {
      setError(e.message);
      const isDepError = /approve dependencies first/i.test(e.message);
      toast.error(
        isDepError ? "Approve dependency first!" : "Action blocked",
        isDepError ? "Click the amber dependency chip inside this card to jump and approve it first." : e.message
      );
    } finally { setBusy(false); }
  }

  function patch(id, data) {
    return apiRequest(`${base}/${id}`, { method: "PATCH", body: JSON.stringify(data) });
  }

  async function showHistory(id) {
    setError("");
    try { const result = await apiRequest(`${base}/${id}/history`); setHistory({ id, versions: result.data }); }
    catch (e) { setError(e.message); toast.error("Could not load history", e.message); }
  }

  function jumpToRequirement(id, openEdit = false) {
    setTab("review");
    setFilter("all");
    setSearch("");
    setHighlightedId(String(id));
    if (openEdit) setEditing(id);
    window.setTimeout(() => {
      document.getElementById(`req-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    window.setTimeout(() => setHighlightedId(""), 2600);
  }

  const notifications = useMemo(
    () => buildProjectNotifications({ projectId, project, documents, requirements: items, validation, connection, codebaseStatus }),
    [projectId, project, documents, items, validation, connection, codebaseStatus]
  );

  const approvedCount = items.filter((item) => item.status === "accepted").length;
  const pendingCount = items.filter((item) => item.status === "pending_review").length;
  const rejectedCount = items.filter((item) => item.status === "rejected").length;
  const visible = items.filter((item) => (filter === "all" || item.status === filter) &&
    `${item.requirementId} ${item.description} ${item.primaryCategory}`.toLowerCase().includes(search.toLowerCase()));

  return <main className="dashboard-shell">
    <header className="topbar">
      <Link className="brand" href="/dashboard"><span className="brand-mark"><Icon name="spark" /></span>Aether</Link>
      <nav className="topbar-center">
        <Link className="topbar-link" href="/dashboard">All Projects</Link>
        <Link className="topbar-link" href={`/projects/${projectId}`}>Project Overview</Link>
        <Link className="topbar-link active" href={`/projects/${projectId}/requirements`}>Requirements</Link>
      </nav>
      <div className="user-menu">
        <NotificationBell notifications={notifications} storageKey={String(projectId)} />
        <Link className="button-secondary" href={`/projects/${projectId}`}>← Back to project</Link>
      </div>
    </header>

    <section className="dashboard-content phase-workspace">
      <p className="eyebrow">PHASE 2 · {project?.name || "PROJECT"}</p>
      <h1>Requirement Workspace &amp; Intent Graph</h1>
      <p>Review what AI extracted, approve valid requirements, connect dependencies, and sync your approved map to Neo4j.</p>

      <ProjectJourney
        compact
        projectId={projectId}
        project={project}
        documents={documents}
        requirements={items}
        connection={connection}
        codebaseStatus={codebaseStatus}
      />

      <details className="guide-box">
        <summary><Icon name="help" size={15} /> How Phase 2 review works (Read this first!)</summary>
        <div className="guide-grid">
          <div><strong>Approve vs Reject</strong><p>Only <b>Approved</b> requirements appear in the graph and get matched to GitHub code in Phase 3.</p></div>
          <div><strong>Why &ldquo;Approve dependencies first&rdquo;?</strong><p>If a card shows an amber <code>depends_on · REQ-061</code> chip, click that chip to jump to <code>REQ-061</code> and approve it first!</p></div>
          <div><strong>What is <code>v1 / History</code>?</strong><p>Every edit or approval increases the version number (<code>v2</code>, <code>v3</code>…). Click History to see old versions.</p></div>
          <div><strong>What does <code>Sync to Neo4j</code> do?</strong><p>It saves your approved graph into Neo4j so Phase 3 can link code. Re-syncing clears old suggested code links.</p></div>
        </div>
      </details>

      <div className="req-stats-bar" style={{ marginTop: 16 }}>
        <div><strong>{items.length}</strong><small>Total</small></div>
        <div className="stat-ok"><strong>{approvedCount}</strong><small>Approved</small></div>
        <div className="stat-warn"><strong>{pendingCount}</strong><small>Pending review</small></div>
        <div><strong>{rejectedCount}</strong><small>Rejected</small></div>
        <div><strong>{graph.edges.length}</strong><small>Graph links</small></div>
      </div>

      <div className="phase-toolbar">
        <button className={tab === "review" ? "button-teal" : "button-secondary"} onClick={() => setTab("review")}>1. Review list ({items.length})</button>
        <button className={tab === "graph" ? "button-teal" : "button-secondary"} onClick={() => setTab("graph")}>2. Approved graph ({approvedCount})</button>
      </div>

      {error && <p className="form-error status-banner-err" role="alert">{error}</p>}
      {message && <p className="status-message status-banner" role="status">{message}</p>}

      {loading ? <p>Loading requirements…</p> : tab === "graph" ? <article className="workspace-card">
        <div className="card-heading">
          <div>
            <h2>Approved Requirement Graph</h2>
            <p>{graph.nodes.length} approved requirement(s) · {graph.edges.length} relationship link(s). Click <b>Sync to Neo4j</b> after approving changes.</p>
          </div>
          <button className="button-teal" disabled={busy} onClick={() => run(() => apiRequest(`${base}/graph/sync`, { method: "POST" }), "Graph synced to Neo4j!", "Now open Phase 3 (GitHub) to analyze code or suggest links.")}>
            <Icon name="refresh" size={14} /> Sync to Neo4j
          </button>
        </div>
        <RequirementGraph graph={graph} onSelect={(id) => jumpToRequirement(id, true)} />
      </article> : <>
        <div className="phase-toolbar">
          <input aria-label="Search requirements" placeholder="Search by ID (e.g. REQ-061), text, or category…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Filter by status" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="all">All statuses ({items.length})</option>
            <option value="pending_review">Pending review ({pendingCount})</option>
            <option value="accepted">Approved ({approvedCount})</option>
            <option value="rejected">Rejected ({rejectedCount})</option>
          </select>
          <button className="button-secondary" onClick={() => setCreating(!creating)}>{creating ? "Close form" : "+ Add requirement"}</button>
        </div>

        {creating && <Editor item={blank} items={items} busy={busy} onCancel={() => setCreating(false)} onSave={(data) => run(async () => {
          const body = { description: data.description, requirementType: data.requirementType,
            primaryCategory: data.primaryCategory, priority: data.priority, tags: data.tags };
          await apiRequest(`${base}/manual`, { method: "POST", body: JSON.stringify(body) }); setCreating(false);
        }, "Requirement added for review.")} />}

        {validation.areasToReview.length > 0 && <details className="workspace-card" style={{ marginBottom: 14 }}><summary>Potential missing areas to check ({validation.areasToReview.length})</summary>
          <p className="muted small-text" style={{ marginTop: 8 }}>Your document didn&rsquo;t clearly mention these categories. Add requirements if your project needs them:</p>
          <ul className="small-text">{validation.areasToReview.map((area) => <li key={area}>{area}</li>)}</ul>
        </details>}

        <div className="phase-list">{visible.map((item) => {
          const check = validation.requirements.find((v) => v.id === item._id);
          const itemLinks = item.links || [];
          return <article className={`requirement-card ${highlightedId === item._id ? "req-highlighted" : ""}`} id={`req-${item._id}`} key={item._id}>
            <div className="requirement-heading">
              <span className="requirement-id">{item.requirementId} · v{item.version || 1}</span>
              <span className={`status-pill ${item.status === "accepted" ? "pill-ok" : item.status === "rejected" ? "pill-danger" : "pill-warn"}`}>{item.status.replaceAll("_", " ")}</span>
            </div>
            {editing === item._id ? <Editor key={`${item._id}-${item.version}`} item={item} items={items} suggestions={check?.suggestedLinks || []} busy={busy}
              onCancel={() => setEditing(null)} onSave={(data) => run(async () => { await patch(item._id, data); setEditing(null); }, "Changes saved for review.")} /> : <>
              <h3>{item.description}</h3>
              <div className="requirement-meta"><span className="meta-tag">{item.primaryCategory}</span><span className="meta-tag">{item.priority}</span><span className="meta-tag">{item.source?.documentName}</span></div>
              {check?.findings.map((finding) => <p className="phase-finding" key={finding}>⚠ {finding}</p>)}
              {check?.duplicates.length > 0 && <p className="phase-finding">⚠ Possible duplicate of {check.duplicates.map((id) => items.find((r) => r._id === id)?.requirementId || id).join(", ")}</p>}

              {itemLinks.length > 0 && <div className="dep-chip-row">
                {itemLinks.map((link) => {
                  const targetReq = items.find((r) => String(r._id) === String(link.targetId));
                  const isApproved = targetReq?.status === "accepted";
                  const needsFirst = link.type === "depends_on" && !isApproved;
                  return (
                    <button
                      type="button"
                      key={`${link.type}-${link.targetId}`}
                      className={`dep-chip ${needsFirst ? "dep-pending" : isApproved ? "dep-ok" : ""}`}
                      onClick={() => jumpToRequirement(link.targetId)}
                      title={needsFirst ? "Click to jump and approve this dependency first" : "Click to jump to this requirement"}
                    >
                      <span>{link.type} · <b>{targetReq?.requirementId || link.targetId}</b></span>
                      <small>{targetReq ? (isApproved ? "Approved" : targetReq.status.replaceAll("_", " ")) : ""}</small>
                    </button>
                  );
                })}
              </div>}

              <details><summary>Source evidence and extraction findings</summary><blockquote>{item.supportingText}</blockquote>
                {(item.issues || []).map((issue, index) => <p key={index}><strong>{issue.issueType}</strong> · {issue.details} {issue.suggestion}</p>)}
                {item.quality && <p className="file-hint">These findings describe the original extraction.</p>}
              </details>
              <div className="review-actions">
                <button className="button-secondary" onClick={() => setEditing(item._id)}>Edit &amp; map links</button>
                <button className="button-secondary" onClick={() => showHistory(item._id)}>History</button>
                {item.status !== "accepted" && <button className="button-review-accept" disabled={busy} onClick={() => run(() => patch(item._id, { status: "accepted" }), `${item.requirementId} approved!`)}>Approve</button>}
                {item.status !== "rejected" && <button className="button-review-reject" disabled={busy} onClick={() => run(() => patch(item._id, { status: "rejected" }), `${item.requirementId} rejected.`)}>Reject</button>}
                {item.status === "accepted" && <button className="button-secondary" disabled={busy} onClick={() => run(() => patch(item._id, { status: "pending_review" }), `${item.requirementId} returned to review.`)}>Return to review</button>}
              </div>
            </>}
            {history?.id === item._id && <section className="phase-history"><h4>Version history</h4>
              {history.versions.map((v) => <details key={v.version}><summary>v{v.version} · {v.status} · {v.changedAt ? new Date(v.changedAt).toLocaleString() : ""}</summary>
                <p>{v.description}</p><p>{v.primaryCategory} · {v.priority}</p>
                {(v.links || []).map((l) => <p key={`${l.type}-${l.targetId}`}>{l.type} · {String(l.targetId)}</p>)}
              </details>)}
              <button className="button-secondary" onClick={() => setHistory(null)}>Close history</button>
            </section>}
          </article>;
        })}</div>
        {!visible.length && <div className="empty-state"><h3>No matching requirements</h3><p>Clear your search box or change the status filter above.</p></div>}
      </>}
    </section>
  </main>;
}
