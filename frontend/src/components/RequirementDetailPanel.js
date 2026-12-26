"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import Icon from "./Icon";

const CATEGORIES = [
  "Functional Requirements", "Non-Functional Requirements", "Security Requirements", "Performance Requirements",
  "Scalability Requirements", "Reliability and Availability Requirements", "Usability and Accessibility Requirements",
  "Compatibility Requirements", "Data and Privacy Requirements", "Compliance Requirements", "Integration Requirements",
  "Business Requirements"
];
const TYPES = ["Functional", "Non-Functional", "Business"];
const PRIORITIES = ["Unknown", "Critical", "High", "Medium", "Low"];
const LINK_TYPES = ["depends_on", "related_to", "conflicts_with"];

function computeWordDiff(oldText = "", newText = "") {
  const a = oldText.trim().split(/\s+/).filter(Boolean);
  const b = newText.trim().split(/\s+/).filter(Boolean);
  const m = a.length;
  const n = b.length;
  if (m * n > 40000) {
    return [{ type: "removed", text: oldText }, { type: "added", text: newText }];
  }
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "same", text: a[i] });
      i++; j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "removed", text: a[i] });
      i++;
    } else {
      out.push({ type: "added", text: b[j] });
      j++;
    }
  }
  while (i < m) out.push({ type: "removed", text: a[i++] });
  while (j < n) out.push({ type: "added", text: b[j++] });
  return out;
}

export default function RequirementDetailPanel({
  projectId,
  item,
  allItems = [],
  validationInfo = null,
  onClose,
  onChanged,
  onJumpToId
}) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [reqType, setReqType] = useState("Functional");
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [priority, setPriority] = useState("Unknown");
  const [tags, setTags] = useState("");
  const [links, setLinks] = useState([]);
  const [newLinkTarget, setNewLinkTarget] = useState("");
  const [newLinkType, setNewLinkType] = useState("depends_on");
  const [criteria, setCriteria] = useState([]);
  const [newCriterion, setNewCriterion] = useState("");
  const [newCriterionFormat, setNewCriterionFormat] = useState("standard");
  const [history, setHistory] = useState([]);
  const [showHistory, setShowHistory] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const [splitLines, setSplitLines] = useState("");
  const [mergeTarget, setMergeTarget] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!item) return;
    const frame = window.requestAnimationFrame(() => {
      setTitle(item.title || "");
      setDescription(item.description || "");
      setReqType(item.requirementType || "Functional");
      setCategory(item.primaryCategory || CATEGORIES[0]);
      setPriority(item.priority || "Unknown");
      setTags((item.tags || []).join(", "));
      setLinks((item.links || []).map((l) => ({ targetId: String(l.targetId), type: l.type })));
      setCriteria(item.acceptanceCriteria || []);
      setEditing(false);
      setShowHistory(false);
      setSplitOpen(false);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [item]);

  useEffect(() => {
    if (!item) return;
    function onKey(e) { if (e.key === "Escape") onClose(); }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [item, onClose]);

  if (!item) return null;

  const base = `/projects/${projectId}/requirements`;

  async function saveEdits(event) {
    event.preventDefault();
    setBusy(true);
    try {
      await apiRequest(`${base}/${item._id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: title.trim(),
          description: description.trim(),
          requirementType: reqType,
          primaryCategory: category,
          priority,
          tags: tags.split(",").map((t) => t.trim()).filter(Boolean),
          links,
          expectedVersion: item.version || 1
        })
      });
      toast.success("Requirement updated", "Changes saved and queued for review.");
      setEditing(false);
      await onChanged?.();
    } catch (err) {
      toast.error("Save failed", err.message);
    } finally { setBusy(false); }
  }

  async function setStatus(status) {
    setBusy(true);
    try {
      await apiRequest(`${base}/${item._id}`, {
        method: "PATCH",
        body: JSON.stringify({ status, expectedVersion: item.version || 1 })
      });
      toast.success(status === "accepted" ? "Requirement approved" : status === "rejected" ? "Requirement rejected" : "Returned to review");
      await onChanged?.();
    } catch (err) {
      toast.error(
        /approve dependencies first/i.test(err.message) ? "Approve dependencies first" : "Update failed",
        err.message
      );
    } finally { setBusy(false); }
  }

  async function saveCriteria(nextList) {
    setBusy(true);
    try {
      const res = await apiRequest(`${base}/${item._id}/acceptance-criteria`, {
        method: "PATCH",
        body: JSON.stringify({ criteria: nextList })
      });
      setCriteria(res.data.acceptanceCriteria || []);
      toast.success("Acceptance criteria saved");
      await onChanged?.();
    } catch (err) {
      toast.error("Could not save criteria", err.message);
    } finally { setBusy(false); }
  }

  async function suggestCriteria() {
    setBusy(true);
    try {
      const res = await apiRequest(`${base}/${item._id}/acceptance-criteria/suggest`, { method: "POST" });
      setCriteria(res.data.requirement?.acceptanceCriteria || []);
      const count = res.data.addedCount || 0;
      toast.success(
        count > 0 ? `Added ${count} AI suggestion${count === 1 ? "" : "s"}` : "No new suggestions",
        res.data.usedFallback
          ? "Generated with deterministic Given-When-Then templates — tick to approve."
          : "AI suggestions stay unapproved until you check the box."
      );
      await onChanged?.();
    } catch (err) {
      toast.error("Could not suggest criteria", err.message);
    } finally { setBusy(false); }
  }

  async function loadHistory() {
    setShowHistory((v) => !v);
    if (showHistory) return;
    try {
      const res = await apiRequest(`${base}/${item._id}/history`);
      setHistory(res.data || []);
    } catch (err) {
      toast.error("Could not load history", err.message);
    }
  }

  async function restoreVersion(ver) {
    setBusy(true);
    try {
      await apiRequest(`${base}/${item._id}/restore`, {
        method: "POST",
        body: JSON.stringify({ version: ver })
      });
      toast.success(`Restored v${ver}`, "Saved as a new version for review.");
      await onChanged?.();
    } catch (err) {
      toast.error("Restore failed", err.message);
    } finally { setBusy(false); }
  }

  async function handleSplit() {
    const parts = splitLines.split("\n").map((s) => s.trim()).filter(Boolean);
    if (parts.length < 2) { toast.warning("Add at least 2 lines", "Write one new requirement per line."); return; }
    setBusy(true);
    try {
      const res = await apiRequest(`${base}/${item._id}/split`, { method: "POST", body: JSON.stringify({ parts }) });
      toast.success(`Split into ${res.data.length} requirements`);
      setSplitOpen(false);
      setSplitLines("");
      await onChanged?.();
      onClose();
    } catch (err) {
      toast.error("Split failed", err.message);
    } finally { setBusy(false); }
  }

  async function handleMerge() {
    if (!mergeTarget) return;
    setBusy(true);
    try {
      await apiRequest(`${base}/merge`, { method: "POST", body: JSON.stringify({ primaryId: item._id, duplicateId: mergeTarget }) });
      toast.success("Merged duplicate requirement");
      setMergeTarget("");
      await onChanged?.();
    } catch (err) {
      toast.error("Merge failed", err.message);
    } finally { setBusy(false); }
  }

  const targetOptions = allItems.filter((r) => r._id !== item._id && r.status !== "rejected");

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="Requirement details">
      <aside className="detail-drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-head">
          <div>
            <div className="drawer-id-row">
              <span className="req-id-chip">{item.requirementId}</span>
              <span className="badge badge-neutral">v{item.version || 1}</span>
              <span className={`badge badge-${item.status === "accepted" ? "success" : item.status === "rejected" ? "danger" : "warning"}`}>
                {item.status.replaceAll("_", " ")}
              </span>
              {item.origin === "extracted" && <span className="badge badge-info">AI extracted</span>}
            </div>
            <small className="muted">Updated {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "—"}</small>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close panel"><Icon name="close" size={18} /></button>
        </div>

        <div className="drawer-actions-bar">
          {item.status !== "accepted" && <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => setStatus("accepted")}>Approve</button>}
          {item.status !== "rejected" && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setStatus("rejected")}>Reject</button>}
          {item.status === "accepted" && <button type="button" className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setStatus("pending_review")}>Mark for review</button>}
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing((v) => !v)}>{editing ? "Cancel edit" : "Edit"}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadHistory}>History</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplitOpen((v) => !v)}>Split</button>
        </div>

        <div className="drawer-body">
          {editing ? (
            <form className="form-grid" onSubmit={saveEdits}>
              <label className="field"><span>Title (optional short label)</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} /></label>
              <label className="field"><span>Description</span><textarea className="textarea" rows={4} required value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} /></label>
              <div className="two-col">
                <label className="field"><span>Type</span><select className="select" value={reqType} onChange={(e) => setReqType(e.target.value)}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></label>
                <label className="field"><span>Priority</span><select className="select" value={priority} onChange={(e) => setPriority(e.target.value)}>{PRIORITIES.map((p) => <option key={p}>{p}</option>)}</select></label>
              </div>
              <label className="field"><span>Category</span><select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
              <label className="field"><span>Tags (comma separated)</span><input className="input" value={tags} onChange={(e) => setTags(e.target.value)} /></label>

              <fieldset className="link-fieldset">
                <legend>Dependencies &amp; Relationships</legend>
                {links.map((l, i) => (
                  <div key={`${l.type}-${l.targetId}`} className="link-item-row">
                    <span><b>{l.type}</b> · {allItems.find((r) => r._id === l.targetId)?.requirementId || l.targetId}</span>
                    <button type="button" className="text-link" onClick={() => setLinks(links.filter((_, idx) => idx !== i))}>Remove</button>
                  </div>
                ))}
                <div className="link-add-row">
                  <select className="select" value={newLinkType} onChange={(e) => setNewLinkType(e.target.value)}>{LINK_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
                  <select className="select" value={newLinkTarget} onChange={(e) => setNewLinkTarget(e.target.value)}>
                    <option value="">Select requirement…</option>
                    {targetOptions.map((r) => <option key={r._id} value={r._id}>{r.requirementId} · {r.description.slice(0, 48)}</option>)}
                  </select>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={!newLinkTarget} onClick={() => {
                    if (links.some((l) => l.targetId === newLinkTarget && l.type === newLinkType)) return;
                    setLinks([...links, { targetId: newLinkTarget, type: newLinkType }]);
                    setNewLinkTarget("");
                  }}>Add</button>
                </div>
              </fieldset>

              <div className="view-actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
                <small className="muted">Editing returns approved items to pending review.</small>
              </div>
            </form>
          ) : (
            <>
              <section className="drawer-section">
                {item.title && <h2 className="drawer-title">{item.title}</h2>}
                <p className="drawer-desc">{item.description}</p>
                <div className="chip-row">
                  <span className="badge badge-neutral">{item.primaryCategory}</span>
                  <span className="badge badge-neutral">{item.requirementType}</span>
                  <span className={`badge badge-${item.priority === "Critical" ? "danger" : item.priority === "High" ? "warning" : "neutral"}`}>{item.priority}</span>
                  {(item.tags || []).map((t) => <span key={t} className="badge badge-info">{t}</span>)}
                </div>
              </section>

              {(validationInfo?.findings?.length > 0 || validationInfo?.duplicates?.length > 0) && (
                <section className="drawer-section alert-box-warn">
                  <h4>Validation Findings</h4>
                  {validationInfo.findings.map((f) => <p key={f}>• {f}</p>)}
                  {validationInfo.duplicates.length > 0 && (
                    <p>• Possible duplicate of: {validationInfo.duplicates.map((id) => allItems.find((r) => r._id === id)?.requirementId || id).join(", ")}</p>
                  )}
                </section>
              )}

              {(item.links || []).length > 0 && (
                <section className="drawer-section">
                  <h4>Relationships</h4>
                  <div className="chip-row">
                    {item.links.map((l) => {
                      const target = allItems.find((r) => String(r._id) === String(l.targetId));
                      const ok = target?.status === "accepted";
                      return (
                        <button key={`${l.type}-${l.targetId}`} type="button" className={`dep-chip ${l.type === "conflicts_with" ? "dep-conflict" : l.type === "depends_on" && !ok ? "dep-pending" : ok ? "dep-ok" : ""}`} onClick={() => target && onJumpToId?.(target._id)}>
                          <span>{l.type} · <b>{target?.requirementId || l.targetId}</b></span>
                          <small>{target?.status.replaceAll("_", " ") || ""}</small>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="drawer-section">
                <h4>Source Evidence</h4>
                <p className="muted small-text">{item.source?.documentName}{item.source?.page ? ` · Page ${item.source.page}` : ""}{item.source?.section ? ` · ${item.source.section}` : ""}</p>
                <blockquote className="evidence-quote">{item.supportingText}</blockquote>
              </section>

              <section className="drawer-section">
                <div className="panel-head" style={{ marginBottom: 8 }}>
                  <h4 style={{ margin: 0 }}>Acceptance Criteria</h4>
                  <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={suggestCriteria}>
                    <Icon name="spark" size={12} /> {busy ? "Working…" : "Suggest with AI"}
                  </button>
                </div>
                {criteria.length === 0 ? <p className="muted small-text">No acceptance criteria defined yet.</p> : (
                  <ul className="criteria-list">
                    {criteria.map((c, idx) => (
                      <li key={c.id || idx} className="criteria-row">
                        <input type="checkbox" checked={Boolean(c.approved)} onChange={() => {
                          const next = criteria.map((row, i) => (i === idx ? { ...row, approved: !row.approved } : row));
                          void saveCriteria(next);
                        }} />
                        <div className="criteria-copy">
                          <span>{c.text}</span>
                          <small className="muted">{c.format === "gwt" ? "Given-When-Then" : "Standard"} · {c.origin === "ai_suggested" ? "AI suggestion (unverified until approved)" : c.origin}</small>
                        </div>
                        <button type="button" className="icon-btn" onClick={() => saveCriteria(criteria.filter((_, i) => i !== idx))} aria-label="Remove criterion"><Icon name="close" size={12} /></button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="link-add-row" style={{ marginTop: 8 }}>
                  <select className="select" style={{ maxWidth: 140 }} value={newCriterionFormat} onChange={(e) => setNewCriterionFormat(e.target.value)}>
                    <option value="standard">Standard</option>
                    <option value="gwt">Given/When/Then</option>
                  </select>
                  <input className="input" placeholder="Add testable acceptance condition…" value={newCriterion} onChange={(e) => setNewCriterion(e.target.value)} />
                  <button type="button" className="btn btn-secondary btn-sm" disabled={!newCriterion.trim() || busy} onClick={() => {
                    void saveCriteria([...criteria, { text: newCriterion.trim(), format: newCriterionFormat, origin: "user", approved: true }]);
                    setNewCriterion("");
                  }}>Add</button>
                </div>
              </section>

              <section className="drawer-section">
                <h4>Merge Duplicate</h4>
                <div className="link-add-row">
                  <select className="select" value={mergeTarget} onChange={(e) => setMergeTarget(e.target.value)}>
                    <option value="">Choose duplicate to merge into {item.requirementId}…</option>
                    {targetOptions.map((r) => <option key={r._id} value={r._id}>{r.requirementId} · {r.description.slice(0, 50)}</option>)}
                  </select>
                  <button type="button" className="btn btn-secondary btn-sm" disabled={!mergeTarget || busy} onClick={handleMerge}>Merge</button>
                </div>
              </section>
            </>
          )}

          {splitOpen && (
            <section className="drawer-section">
              <h4>Split into multiple requirements</h4>
              <p className="muted small-text">Write 2–5 separate statements (one per line). The original will be archived as rejected.</p>
              <textarea className="textarea" rows={4} value={splitLines} onChange={(e) => setSplitLines(e.target.value)} placeholder={"Requirement 1...\nRequirement 2..."} />
              <div className="view-actions" style={{ marginTop: 8 }}>
                <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={handleSplit}>Create split requirements</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setSplitOpen(false)}>Cancel</button>
              </div>
            </section>
          )}

          {showHistory && (
            <section className="drawer-section">
              <h4>Version History &amp; Comparison</h4>
              {history.length === 0 ? <p className="muted small-text">No previous versions.</p> : history.map((v) => {
                const isCurrent = v.version === item.version;
                const diffTokens = !isCurrent && v.description !== item.description
                  ? computeWordDiff(v.description || "", item.description || "")
                  : null;
                return (
                  <details key={v.version} className="history-item">
                    <summary>
                      <strong>v{v.version}</strong>{isCurrent ? " (current)" : ""} · {v.status} · {v.changedAt ? new Date(v.changedAt).toLocaleString() : ""}
                    </summary>
                    <p>{v.description}</p>
                    {diffTokens && (
                      <p className="small-text" style={{ marginTop: 6, padding: "6px 8px", borderRadius: 6, background: "rgba(28, 119, 116, 0.06)" }}>
                        <strong style={{ display: "block", marginBottom: 2 }}>Changes vs current v{item.version}:</strong>
                        {diffTokens.map((tok, idx) => (
                          tok.type === "added"
                            ? <mark key={idx} style={{ background: "rgba(22, 163, 74, 0.22)", color: "inherit", borderRadius: 3, padding: "0 2px", marginRight: 3 }}>{tok.text}</mark>
                            : tok.type === "removed"
                              ? <del key={idx} style={{ background: "rgba(220, 38, 38, 0.16)", borderRadius: 3, padding: "0 2px", marginRight: 3 }}>{tok.text}</del>
                              : <span key={idx} style={{ marginRight: 3 }}>{tok.text}</span>
                        ))}
                      </p>
                    )}
                    <small className="muted">{v.primaryCategory} · {v.priority}</small>
                    {!isCurrent && (
                      <div style={{ marginTop: 6 }}>
                        <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => restoreVersion(v.version)}>Restore as new version</button>
                      </div>
                    )}
                  </details>
                );
              })}
            </section>
          )}
        </div>
      </aside>
    </div>
  );
}
