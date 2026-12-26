"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest, getToken } from "../lib/api";
import { useToast } from "./ToastProvider";
import RequirementDetailPanel from "./RequirementDetailPanel";
import { EmptyState, ErrorState, LoadingSkeleton } from "./StateViews";
import Icon from "./Icon";

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";
const CATEGORIES = [
  "Functional Requirements", "Non-Functional Requirements", "Security Requirements", "Performance Requirements",
  "Scalability Requirements", "Reliability and Availability Requirements", "Usability and Accessibility Requirements",
  "Compatibility Requirements", "Data and Privacy Requirements", "Compliance Requirements", "Integration Requirements",
  "Business Requirements"
];
const TABS = [
  { id: "", label: "All" },
  { id: "pending_review", label: "Pending" },
  { id: "accepted", label: "Approved" },
  { id: "rejected", label: "Rejected" },
  { id: "needs_review", label: "Needs Review" },
  { id: "conflicts", label: "Conflicts" }
];

export default function RequirementsTable({ projectId, initialSearch = "", initialSelectedId = "", onDataChange }) {
  const toast = useToast();
  const base = `/projects/${projectId}/requirements`;
  const [rows, setRows] = useState([]);
  const [allItems, setAllItems] = useState([]);
  const [validationMap, setValidationMap] = useState(new Map());
  const [counts, setCounts] = useState({ all: 0, pending_review: 0, accepted: 0, rejected: 0, conflicts: 0, needs_review: 0 });
  const [pagination, setPagination] = useState({ page: 1, limit: 25, total: 0, totalPages: 1 });
  const [tab, setTab] = useState("");
  const [search, setSearch] = useState(initialSearch);
  const [category, setCategory] = useState("");
  const [priority, setPriority] = useState("");
  const [sortBy, setSortBy] = useState("updatedAt");
  const [sortDir, setSortDir] = useState("desc");
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState([]);
  const [detailItem, setDetailItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newDesc, setNewDesc] = useState("");
  const [newCat, setNewCat] = useState(CATEGORIES[0]);
  const [newPri, setNewPri] = useState("Medium");
  const [baselinesOpen, setBaselinesOpen] = useState(false);
  const [baselines, setBaselines] = useState([]);
  const [baselineName, setBaselineName] = useState("");
  const [baselineDesc, setBaselineDesc] = useState("");
  const [baselineBusy, setBaselineBusy] = useState(false);

  async function openBaselines() {
    setBaselinesOpen(true);
    try {
      const res = await apiRequest(`${base}/baselines`);
      setBaselines(res.data || []);
    } catch (err) {
      toast.error("Could not load baselines", err.message);
    }
  }

  async function createBaselineSnapshot(event) {
    event.preventDefault();
    if (!baselineName.trim()) return;
    setBaselineBusy(true);
    try {
      const res = await apiRequest(`${base}/baselines`, {
        method: "POST",
        body: JSON.stringify({ name: baselineName.trim(), description: baselineDesc.trim() })
      });
      setBaselines((cur) => [res.data, ...cur]);
      setBaselineName("");
      setBaselineDesc("");
      toast.success("Baseline snapshot saved", `${res.data.items?.length || 0} approved requirement(s) captured.`);
    } catch (err) {
      toast.error("Baseline failed", err.message);
    } finally {
      setBaselineBusy(false);
    }
  }

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        paginated: "true",
        page: String(page),
        limit: String(pageSize),
        sortBy,
        sortDir
      });
      if (tab) qs.set("status", tab);
      if (search.trim()) qs.set("search", search.trim());
      if (category) qs.set("category", category);
      if (priority) qs.set("priority", priority);

      const [pagedRes, fullRes, valRes] = await Promise.all([
        apiRequest(`${base}?${qs.toString()}`),
        apiRequest(base),
        apiRequest(`${base}/validation`).catch(() => ({ data: { requirements: [] } }))
      ]);
      setRows(pagedRes.data.items || []);
      setPagination(pagedRes.data.pagination || { page: 1, limit: pageSize, total: 0, totalPages: 1 });
      setCounts(pagedRes.data.counts || counts);
      setAllItems(fullRes.data || []);
      const vMap = new Map();
      for (const v of valRes.data?.requirements || []) vMap.set(v.id, v);
      setValidationMap(vMap);
      if (detailItem) {
        const refreshed = (fullRes.data || []).find((r) => r._id === detailItem._id);
        setDetailItem(refreshed || null);
      } else if (initialSelectedId) {
        const found = (fullRes.data || []).find((r) => r._id === initialSelectedId);
        if (found) setDetailItem(found);
      }
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, page, pageSize, sortBy, sortDir, tab, search, category, priority]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void load(); }, 180);
    return () => window.clearTimeout(timer);
  }, [load]);

  async function runBulk(action) {
    if (!selectedIds.length) return;
    setBusy(true);
    try {
      const res = await apiRequest(`${base}/bulk`, {
        method: "POST",
        body: JSON.stringify({ ids: selectedIds, action })
      });
      const ok = res.data.succeeded.length;
      const skipped = res.data.skipped.length;
      if (skipped > 0) {
        toast.warning(`${ok} updated, ${skipped} skipped`, res.data.skipped[0]?.reason || "Check dependencies or conflicts.");
      } else {
        toast.success(`${ok} requirement(s) updated`);
      }
      setSelectedIds([]);
      await load();
      onDataChange?.();
    } catch (err) {
      toast.error("Bulk action failed", err.message);
    } finally { setBusy(false); }
  }

  async function exportFile(format) {
    try {
      const token = getToken();
      const res = await fetch(`${API_URL}${base}/export?format=${format}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `aether-requirements.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${format.toUpperCase()}`);
    } catch (err) {
      toast.error("Export failed", err.message);
    }
  }

  async function addManual(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`${base}/manual`, {
        method: "POST",
        body: JSON.stringify({ description: newDesc.trim(), primaryCategory: newCat, priority: newPri, requirementType: "Functional", tags: [] })
      });
      toast.success("Requirement added");
      setNewDesc("");
      setCreating(false);
      await load();
      onDataChange?.();
    } catch (err) {
      toast.error("Could not add requirement", err.message);
    } finally { setBusy(false); }
  }

  function clearFilters() {
    setTab("");
    setSearch("");
    setCategory("");
    setPriority("");
    setPage(1);
  }

  function toggleSort(field) {
    if (sortBy === field) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else { setSortBy(field); setSortDir("asc"); }
  }

  return (
    <div className="view-stack">
      <div className="view-header">
        <div>
          <h1>Requirements</h1>
          <p className="view-sub">Review, filter, edit, approve, and manage dependencies across your project specification.</p>
        </div>
        <div className="view-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={openBaselines}><Icon name="check" size={14} /> Baselines</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => exportFile("csv")}><Icon name="download" size={14} /> CSV</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => exportFile("json")}><Icon name="download" size={14} /> JSON</button>
          <button type="button" className="btn btn-primary" onClick={() => setCreating((v) => !v)}><Icon name="plus" size={15} /> Add requirement</button>
        </div>
      </div>

      <div className="tab-strip">
        {TABS.map((t) => {
          const count = t.id === "" ? counts.all : counts[t.id] || 0;
          return (
            <button key={t.id || "all"} type="button" className={`tab-btn ${tab === t.id ? "active" : ""}`} onClick={() => { setTab(t.id); setPage(1); setSelectedIds([]); }}>
              {t.label} <span className="tab-count">{count}</span>
            </button>
          );
        })}
      </div>

      {creating && (
        <form className="panel form-grid" onSubmit={addManual}>
          <h3>Add Manual Requirement</h3>
          <textarea className="textarea" rows={2} required placeholder="Describe one clear, testable requirement…" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} maxLength={2000} />
          <div className="toolbar-row">
            <select className="select" value={newCat} onChange={(e) => setNewCat(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
            <select className="select" value={newPri} onChange={(e) => setNewPri(e.target.value)}>{["Unknown", "Critical", "High", "Medium", "Low"].map((p) => <option key={p}>{p}</option>)}</select>
            <button type="submit" className="btn btn-primary" disabled={busy}>Save</button>
            <button type="button" className="btn btn-secondary" onClick={() => setCreating(false)}>Cancel</button>
          </div>
        </form>
      )}

      <div className="toolbar-row">
        <input className="input" placeholder="Search ID, text, category, tag…" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search requirements" />
        <select className="select" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }} aria-label="Filter category">
          <option value="">All categories</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="select" value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); }} aria-label="Filter priority">
          <option value="">All priorities</option>
          {["Critical", "High", "Medium", "Low", "Unknown"].map((p) => <option key={p}>{p}</option>)}
        </select>
        {(tab || search || category || priority) && <button type="button" className="btn btn-secondary btn-sm" onClick={clearFilters}>Clear</button>}
      </div>

      {selectedIds.length > 0 && (
        <div className="bulk-bar">
          <strong>{selectedIds.length} selected</strong>
          <button type="button" className="btn btn-primary btn-xs" disabled={busy} onClick={() => runBulk("approve")}>Approve selected</button>
          <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => runBulk("pending_review")}>Mark pending</button>
          <button type="button" className="btn btn-danger btn-xs" disabled={busy} onClick={() => runBulk("reject")}>Reject selected</button>
          <button type="button" className="text-link" onClick={() => setSelectedIds([])}>Clear selection</button>
        </div>
      )}

      {loading ? <LoadingSkeleton rows={6} height={46} /> : error ? <ErrorState message={error} onRetry={load} /> : rows.length === 0 ? (
        <EmptyState icon="listCheck" title="No matching requirements" description="Adjust your filters or extract requirements from a document in Documents." />
      ) : (
        <>
          <div className="table-wrap">
            <table className="data-table req-data-table">
              <thead>
                <tr>
                  <th style={{ width: 38 }}>
                    <input type="checkbox" aria-label="Select page" checked={selectedIds.length === rows.length && rows.length > 0} onChange={(e) => setSelectedIds(e.target.checked ? rows.map((r) => r._id) : [])} />
                  </th>
                  <th className="sortable" onClick={() => toggleSort("requirementId")}>ID</th>
                  <th>Requirement</th>
                  <th>Category</th>
                  <th className="sortable" onClick={() => toggleSort("priority")}>Priority</th>
                  <th className="sortable" onClick={() => toggleSort("status")}>Status</th>
                  <th>Source</th>
                  <th>Validation</th>
                  <th>Ver</th>
                  <th className="sortable" onClick={() => toggleSort("updatedAt")}>Updated</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const val = validationMap.get(r._id);
                  const hasIssues = Boolean(val?.findings?.length || val?.duplicates?.length || r.analysisStale);
                  return (
                    <tr key={r._id} className="clickable-row" onClick={() => setDetailItem(r)}>
                      <td onClick={(e) => e.stopPropagation()}>
                        <input type="checkbox" aria-label={`Select ${r.requirementId}`} checked={selectedIds.includes(r._id)} onChange={() => setSelectedIds((cur) => cur.includes(r._id) ? cur.filter((id) => id !== r._id) : [...cur, r._id])} />
                      </td>
                      <td><span className="req-id-chip">{r.requirementId}</span></td>
                      <td className="req-desc-cell"><strong>{r.title || r.description}</strong></td>
                      <td className="small-text muted">{r.primaryCategory.replace(" Requirements", "")}</td>
                      <td><span className={`badge badge-${r.priority === "Critical" ? "danger" : r.priority === "High" ? "warning" : "neutral"}`}>{r.priority}</span></td>
                      <td><span className={`badge badge-${r.status === "accepted" ? "success" : r.status === "rejected" ? "danger" : "warning"}`}>{r.status.replaceAll("_", " ")}</span></td>
                      <td className="small-text muted truncate-cell">{r.source?.documentName || "Manual"}</td>
                      <td>{hasIssues ? <span className="badge badge-warning">Review</span> : <span className="badge badge-success">Clean</span>}</td>
                      <td className="small-text muted">v{r.version || 1}</td>
                      <td className="small-text muted">{r.updatedAt ? new Date(r.updatedAt).toLocaleDateString() : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="pagination-bar">
            <span className="muted small-text">
              Showing {(pagination.page - 1) * pagination.limit + 1}–{Math.min(pagination.page * pagination.limit, pagination.total)} of {pagination.total}
            </span>
            <div className="pagination-controls">
              <select className="select" value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} aria-label="Rows per page">
                {[25, 50, 100].map((sz) => <option key={sz} value={sz}>{sz} / page</option>)}
              </select>
              <button type="button" className="btn btn-secondary btn-xs" disabled={pagination.page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</button>
              <span className="small-text">Page {pagination.page} / {pagination.totalPages}</span>
              <button type="button" className="btn btn-secondary btn-xs" disabled={pagination.page >= pagination.totalPages} onClick={() => setPage((p) => p + 1)}>Next</button>
            </div>
          </div>
        </>
      )}

      <RequirementDetailPanel
        projectId={projectId}
        item={detailItem}
        allItems={allItems}
        validationInfo={detailItem ? validationMap.get(detailItem._id) : null}
        onClose={() => setDetailItem(null)}
        onChanged={async () => { await load(); onDataChange?.(); }}
        onJumpToId={(targetId) => {
          const next = allItems.find((r) => r._id === targetId);
          if (next) setDetailItem(next);
        }}
      />

      {baselinesOpen && (
        <div className="modal-backdrop" onClick={() => setBaselinesOpen(false)} role="dialog" aria-modal="true" aria-label="Requirement baselines">
          <div className="modal-card modal-lg" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <div>
                <h3>Approved Requirement Baselines</h3>
                <small className="muted">Freeze immutable snapshots of currently approved requirements for release tracking.</small>
              </div>
              <button type="button" className="icon-btn" onClick={() => setBaselinesOpen(false)} aria-label="Close baselines"><Icon name="close" size={16} /></button>
            </div>
            <form className="form-grid" onSubmit={createBaselineSnapshot} style={{ marginBottom: 16 }}>
              <input className="input" placeholder="Baseline name (e.g. Release 1.0)" required maxLength={120} value={baselineName} onChange={(e) => setBaselineName(e.target.value)} />
              <input className="input" placeholder="Optional release note or scope description" maxLength={500} value={baselineDesc} onChange={(e) => setBaselineDesc(e.target.value)} />
              <button type="submit" className="btn btn-primary btn-sm" disabled={baselineBusy || !baselineName.trim()}>
                {baselineBusy ? "Saving snapshot…" : "Create snapshot"}
              </button>
            </form>
            {baselines.length === 0 ? (
              <p className="muted small-text">No baselines created yet.</p>
            ) : (
              <div style={{ display: "grid", gap: 8, maxHeight: 320, overflowY: "auto" }}>
                {baselines.map((b) => (
                  <div key={b._id} className="panel" style={{ padding: 12 }}>
                    <div className="panel-head" style={{ marginBottom: 4 }}>
                      <strong>{b.name}</strong>
                      <span className="badge badge-success">{b.items?.length || 0} approved</span>
                    </div>
                    {b.description && <p className="small-text muted" style={{ margin: "2px 0" }}>{b.description}</p>}
                    <small className="muted">{b.createdAt ? new Date(b.createdAt).toLocaleString() : ""}</small>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
