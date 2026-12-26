"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ReactFlow, Background, Controls, MiniMap, MarkerType } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { apiRequest } from "../lib/api";
import { useToast } from "./ToastProvider";
import Icon from "./Icon";

const colors = {
  Repository: "#d2ebd8", Directory: "#e6efdc", File: "#e3eff8", Module: "#d8e9f5",
  Class: "#e7ddfa", Function: "#d8f0e5", Method: "#dcf0ea", Component: "#f9e4ce",
  APIEndpoint: "#f9d9da", DatabaseModel: "#eee0f5", Dependency: "#f1e9d3"
};
const kinds = Object.keys(colors);
const links = ["CONTAINS", "DEFINES", "IMPORTS", "CALLS", "DEPENDS_ON", "USES", "EXPOSES", "ACCESSES", "RENDERS"];
const readiness = { empty: "Empty repository", insufficient: "Insufficient code", partial: "Partial analysis", ready: "Ready" };
const traceStatusLabels = {
  pending_review: "Pending review",
  accepted: "Accepted",
  rejected: "Rejected"
};

export default function CodebaseIntelligence({ projectId, onStatusChange }) {
  const base = "/github/codebase/" + projectId;
  const toast = useToast();
  const [status, setStatus] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [graph, setGraph] = useState(null);
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [type, setType] = useState("");
  const [focus, setFocus] = useState("");
  const [graphLoading, setGraphLoading] = useState(false);
  const [showGraph, setShowGraph] = useState(false);
  const [tracing, setTracing] = useState(false);
  const [traceBusyKey, setTraceBusyKey] = useState("");
  const [traceFilter, setTraceFilter] = useState("all");
  const [revision, setRevision] = useState(null);
  const [revisionError, setRevisionError] = useState("");
  const [checking, setChecking] = useState(false);
  const prevStatusRef = useRef(null);

  const applyStatus = useCallback((next) => {
    setStatus(next);
    onStatusChange?.(next);
  }, [onStatusChange]);

  const refresh = useCallback(async () => {
    const result = await apiRequest(base + "/status");
    applyStatus(result.data);
    return result.data;
  }, [base, applyStatus]);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await apiRequest(base + "/status");
        if (active) applyStatus(result.data);
      } catch (err) { if (active) setError(err.message); }
    }
    void load();
    apiRequest(base + "/revision").then((result) => {
      if (active) setRevision(result.data);
    }).catch((err) => { if (active) setRevisionError(err.message); });
    return () => { active = false; };
  }, [base, applyStatus]);

  useEffect(() => {
    if (status?.status !== "running") return;
    let active = true;
    const timer = setInterval(async () => {
      try {
        const result = await apiRequest(base + "/status");
        if (active) applyStatus(result.data);
      } catch (err) { if (active) setError(err.message); }
    }, 2500);
    return () => { active = false; clearInterval(timer); };
  }, [base, status?.status, applyStatus]);

  useEffect(() => {
    if (prevStatusRef.current === "running" && status?.status === "complete") {
      toast.success("Codebase analysis complete!", "Explore the Codebase Graph or click 'Suggest intent links'.");
    } else if (prevStatusRef.current === "running" && status?.status === "failed") {
      toast.error("Codebase analysis failed", status?.message || "Check GitHub & Neo4j connectivity and retry.");
    }
    prevStatusRef.current = status?.status || null;
  }, [status?.status, status?.message, toast]);

  useEffect(() => {
    if (!showGraph || status?.status !== "complete" || !status?.graphAvailable) return;
    let active = true;
    const timer = setTimeout(async () => {
      setGraphLoading(true);
      try {
        const query = new URLSearchParams({ search, kind, type, focus });
        const result = await apiRequest(base + "/graph?" + query);
        if (active) { setGraph(result.data); setSelected(null); }
      } catch (err) { if (active) { setError(err.message); setGraph(null); } }
      finally { if (active) setGraphLoading(false); }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [base, showGraph, status?.status, status?.graphAvailable, status?.commitSha, search, kind, type, focus]);

  async function analyze() {
    setBusy(true);
    setError("");
    setGraph(null);
    setShowGraph(false);
    try {
      await apiRequest(base + "/analyze", { method: "POST" });
      toast.info("Analysis started", "Scanning repository files and saving the Codebase Graph to Neo4j.");
      await refresh();
    } catch (err) {
      setError(err.message);
      toast.error("Could not start analysis", err.message);
    } finally { setBusy(false); }
  }

  async function checkRevision() {
    setChecking(true);
    setRevisionError("");
    try {
      const result = await apiRequest(base + "/revision");
      setRevision(result.data);
      toast.info("Commit checked", result.data.commitSha ? `Latest commit: ${result.data.commitSha.slice(0, 8)}` : "No commits on branch yet.");
    } catch (err) {
      setRevisionError(err.message);
      toast.error("Commit check failed", err.message);
    } finally { setChecking(false); }
  }

  async function suggestTraces() {
    setTracing(true);
    setError("");
    try {
      const result = await apiRequest(base + "/traces", { method: "POST" });
      await refresh();
      const count = result.data.traces?.length || 0;
      if (count > 0) toast.success(`${count} link suggestion${count === 1 ? "" : "s"} found`, "Review each match below and click Accept or Reject.");
      else toast.info("No strong matches found", "Make sure approved requirements are synced to Neo4j and match code naming/terms.");
    } catch (err) {
      setError(err.message);
      toast.error("Could not suggest links", err.message);
    } finally { setTracing(false); }
  }

  async function reviewTrace(trace, nextStatus) {
    const key = `${trace.requirementId}:${trace.nodeId}`;
    setTraceBusyKey(key);
    setError("");
    try {
      await apiRequest(base + "/traces", {
        method: "PATCH",
        body: JSON.stringify({ requirementId: trace.requirementId, nodeId: trace.nodeId, status: nextStatus })
      });
      await refresh();
      if (nextStatus === "accepted") toast.success("Link accepted", `${trace.requirementName} ↔ ${trace.nodeName} saved as verified in Neo4j.`);
      else if (nextStatus === "rejected") toast.info("Link rejected", `Removed suggested Neo4j link for ${trace.requirementName}.`);
      else toast.info("Returned to review", `${trace.requirementName} ↔ ${trace.nodeName} is pending again.`);
    } catch (err) {
      setError(err.message);
      toast.error("Review failed", err.message);
    } finally { setTraceBusyKey(""); }
  }

  const flowNodes = useMemo(() => (graph?.nodes || []).map((node, index) => ({
    id: node.id,
    position: { x: (index % 5) * 245, y: Math.floor(index / 5) * 115 },
    data: { label: <div className="graph-node-label"><strong>{node.name}</strong><small>{node.kind}</small></div> },
    style: { width: 205, border: "1px solid #829b96", borderRadius: 10, background: colors[node.kind], color: "#173c35" }
  })), [graph]);

  const flowEdges = useMemo(() => (graph?.edges || []).map((edge) => ({
    ...edge, label: edge.type, type: "smoothstep", markerEnd: { type: MarkerType.ArrowClosed },
    style: { stroke: ["CALLS", "DEPENDS_ON", "IMPORTS"].includes(edge.type) ? "#0b7668" : "#849691" },
    labelStyle: { fill: "#133438", fontSize: 10, fontWeight: 700 },
    labelBgStyle: { fill: "#f6f8f5", fillOpacity: 0.9 }
  })), [graph]);

  const summary = status?.summary;
  const running = status?.status === "running";
  const allTraces = useMemo(() => (status?.traces || []).map((trace) => ({ ...trace, status: trace.status || "pending_review" })), [status?.traces]);
  const pendingTraces = allTraces.filter((trace) => trace.status === "pending_review").length;
  const acceptedTraces = allTraces.filter((trace) => trace.status === "accepted").length;
  const rejectedTraces = allTraces.filter((trace) => trace.status === "rejected").length;
  const visibleTraces = allTraces.filter((trace) => traceFilter === "all" || trace.status === traceFilter);
  const supportedLanguages = status?.supportedLanguages || ["TypeScript", "JavaScript", "Python", "Java"];

  function resetFilters() { setSearch(""); setKind(""); setType(""); setFocus(""); }

  return <article className="workspace-card codebase-intelligence" id="codebase-intelligence">
    <div className="card-heading">
      <div>
        <p className="eyebrow">CODEBASE INTELLIGENCE</p>
        <h2><Icon name="code" size={20} /> Repository Analysis &amp; Mapping</h2>
        <p>Branch <b>{status?.branch || "…"}</b> · Latest commit <code>{revision ? revision.commitSha?.slice(0, 8) || "No commits" : "Not checked"}</code></p>
      </div>
      <span className={`status-pill ${status?.status === "complete" ? "pill-ok" : status?.status === "failed" ? "pill-danger" : status?.status === "running" ? "pill-warn" : "pill-muted"}`}>
        {status?.status ? status.status.replaceAll("_", " ") : "loading"}
      </span>
    </div>

    <div className="guide-inline">
      <Icon name="info" size={16} />
      <p><b>What happens here?</b> (1) <b>Start Codebase Analysis</b> reads your files, functions, classes, and APIs into Neo4j. (2) <b>Suggest intent links</b> finds which functions may implement your approved requirements. (3) Click <b>Accept</b> or <b>Reject</b> on each suggested link.</p>
    </div>

    <p className="parser-note"><b>AST Parser coverage:</b> {supportedLanguages.join(", ")} are fully parsed (symbols, imports, calls, endpoints). Other languages are recorded as file metadata only.</p>

    {revisionError && <p role="alert" className="form-error">{revisionError}</p>}
    <div className="codebase-actions">
      <button className="button-secondary" disabled={checking || busy || running} onClick={checkRevision}>
        <Icon name="refresh" size={14} /> {checking ? "Checking…" : "Check latest commit"}
      </button>
      <button className="button-teal" disabled={busy || running || tracing} onClick={analyze}>
        {running ? "Analysing…" : status?.status === "complete" ? "Analyse again" : "Start Codebase Analysis"}
      </button>
      {status?.graphAvailable && <button className="button-secondary" onClick={() => setShowGraph(!showGraph)}>
        {showGraph ? "Hide Codebase Graph" : "Explore Codebase Graph"}
      </button>}
      {status?.graphAvailable && <button className="button-secondary" disabled={tracing || busy || running} onClick={suggestTraces}>
        <Icon name="link" size={14} /> {tracing ? "Matching requirements…" : "Suggest intent links"}
      </button>}
    </div>

    {running && <p role="status" className="status-message"><span className="loading-dot" />{status.stage || "Analysing repository"}…</p>}
    {status?.message && <p role="status" className={status.status === "failed" ? "form-error" : "file-hint"}>{status.message}</p>}
    {error && <p role="alert" className="form-error">{error}</p>}

    {summary && <div className="codebase-summary">
      <h3>Analysis result: {readiness[summary.readiness] || summary.readiness}</h3>
      <p className="muted small-text">Commit <code>{status.commitSha?.slice(0, 8) || "None"}</code> · Languages found: {summary.languages?.join(", ") || "None"}</p>
      <dl className="codebase-meta">
        {[
          ["Source files", summary.sourceFiles], ["Parsed", summary.parsedFiles],
          ["Symbols", summary.symbols], ["Modules", summary.modules],
          ["Graph nodes", summary.nodes], ["Relationships", summary.relationships],
          ["Unsupported", summary.unsupportedFiles], ["Skipped", summary.skippedFiles],
          ["Failed", summary.failedFiles]
        ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {summary.findings?.map((finding) => <p key={finding} className="phase-finding">{finding}</p>)}
    </div>}

    {allTraces.length > 0 && <div className="codebase-summary" id="trace-review">
      <div className="trace-head">
        <div>
          <h3>Suggested Trace Links ({allTraces.length})</h3>
          <p className="muted small-text">AI suggested these requirement-to-code matches using keywords + E5 semantic similarity. Accepting marks the Neo4j link as verified; rejecting removes the suggested edge. Rejected decisions and manual links are preserved across trace re-runs.</p>
        </div>
      </div>

      <div className="trace-filters">
        {[
          ["all", `All (${allTraces.length})`],
          ["pending_review", `Pending (${pendingTraces})`],
          ["accepted", `Accepted (${acceptedTraces})`],
          ["rejected", `Rejected (${rejectedTraces})`]
        ].map(([key, label]) => (
          <button key={key} type="button" className={traceFilter === key ? "button-teal" : "button-secondary"} onClick={() => setTraceFilter(key)}>
            {label}
          </button>
        ))}
      </div>

      <div className="trace-list">
        {visibleTraces.map((trace) => {
          const busyKey = `${trace.requirementId}:${trace.nodeId}`;
          const isBusy = traceBusyKey === busyKey;
          return (
            <article className={`trace-card trace-${trace.status}`} key={busyKey}>
              <div className="trace-card-top">
                <div className="trace-link-title">
                  <span className="requirement-id">{trace.requirementName}</span>
                  <span className="trace-arrow">↔</span>
                  <strong>{trace.nodeName}</strong>
                  {trace.nodeKind && <span className="meta-tag">{trace.nodeKind}</span>}
                </div>
                <div className="trace-card-badges">
                  {trace.manual && <span className="meta-tag">Manual</span>}
                  {trace.stale && <span className="status-pill pill-warn">Stale</span>}
                  <span className="meta-tag">{Math.round(trace.confidence * 100)}% match</span>
                  <span className={`status-pill ${trace.status === "accepted" ? "pill-ok" : trace.status === "rejected" ? "pill-danger" : "pill-warn"}`}>
                    {traceStatusLabels[trace.status] || trace.status}
                  </span>
                </div>
              </div>
              {(trace.nodePath || trace.evidence?.length > 0 || trace.explanation) && (
                <p className="trace-meta">
                  {trace.nodePath ? <><code>{trace.nodePath}{trace.nodeLine ? `:${trace.nodeLine}` : ""}</code> · </> : null}
                  {trace.explanation || `Matched words: ${trace.evidence?.join(", ") || "—"}`}
                </p>
              )}
              <div className="review-actions">
                {trace.status !== "accepted" && (
                  <button type="button" className="button-review-accept" disabled={isBusy} onClick={() => reviewTrace(trace, "accepted")}>
                    {isBusy ? "Saving…" : "Accept link"}
                  </button>
                )}
                {trace.status !== "rejected" && (
                  <button type="button" className="button-review-reject" disabled={isBusy} onClick={() => reviewTrace(trace, "rejected")}>
                    {isBusy ? "Saving…" : "Reject"}
                  </button>
                )}
                {trace.status !== "pending_review" && (
                  <button type="button" className="button-secondary" disabled={isBusy} onClick={() => reviewTrace(trace, "pending_review")}>
                    Return to review
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {!visibleTraces.length && <p className="muted small-text">No trace links in this filter.</p>}
      </div>
    </div>}

    {showGraph && status?.graphAvailable && <div className="codebase-explorer">
      <h3>Explore Codebase Graph</h3>
      <p className="muted small-text">Search by file/function name, filter by type, or click any box below to see its connections.</p>
      <div className="codebase-actions">
        <input aria-label="Search code graph" placeholder="Search name or path" value={search} maxLength={100}
          onChange={(event) => { setSearch(event.target.value); setFocus(""); }} />
        <select aria-label="Node type" value={kind} onChange={(event) => { setKind(event.target.value); setFocus(""); }}>
          <option value="">All node types</option>{kinds.map((item) => <option key={item}>{item}</option>)}
        </select>
        <select aria-label="Relationship type" value={type} onChange={(event) => setType(event.target.value)}>
          <option value="">All relationships</option>{links.map((item) => <option key={item}>{item}</option>)}
        </select>
        <button className="button-secondary" onClick={resetFilters}>Reset view</button>
      </div>
      {graphLoading && <p role="status">Loading graph…</p>}
      {graph && <p className="small-text muted">{graph.nodes.length} of {graph.total} matching nodes{graph.limited ? ". Search or click a node to narrow the view." : ""}</p>}
      {graph?.nodes.length > 0 && <div className="codebase-flow">
        <ReactFlow
          forceColorMode="light"
          key={graph.nodes.map((node) => node.id).join(",")}
          nodes={flowNodes}
          edges={flowEdges}
          fitView
          nodesDraggable={false}
          nodesConnectable={false}
          onNodeClick={(_, node) => setSelected(graph.nodes.find((item) => item.id === node.id))}
        >
          <Background color="#d3e0d8" gap={20} />
          <Controls />
          <MiniMap nodeColor={(node) => node.style?.background || "#d8e9f5"} maskColor="rgba(246,248,245,0.65)" />
        </ReactFlow>
      </div>}
      {graph && !graph.nodes.length && <p className="muted small-text">No matching nodes.</p>}
      {selected && <div className="codebase-node-detail">
        <strong>{selected.name}</strong><p className="muted small-text">{selected.kind} · {selected.language || "Repository"}</p>
        <p className="small-text">{selected.path || "Repository root"}{selected.line ? " · Lines " + selected.line + "–" + selected.endLine : ""}</p>
        <p className="small-text">{graph?.edges.filter((edge) => edge.source === selected.id || edge.target === selected.id).length || 0} visible connections</p>
        <button className="button-secondary" onClick={() => { setSearch(""); setKind(""); setFocus(selected.id); }}>Explore connections</button>
      </div>}
    </div>}
  </article>;
}
