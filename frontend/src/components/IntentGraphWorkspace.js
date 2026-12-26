"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ReactFlow, Background, Controls, MiniMap, MarkerType } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { apiRequest } from "../lib/api";
import { useTheme } from "./ThemeProvider";
import { useToast } from "./ToastProvider";
import { EmptyState, ErrorState, LoadingSkeleton } from "./StateViews";
import Icon from "./Icon";

export default function IntentGraphWorkspace({ projectId, onOpenRequirement }) {
  const { theme } = useTheme();
  const toast = useToast();
  const [graph, setGraph] = useState({ nodes: [], edges: [], syncStatus: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [relType, setRelType] = useState("");
  const [focusId, setFocusId] = useState("");
  const [selected, setSelected] = useState(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [grouped, setGrouped] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState(() => new Set());
  const [autoGroupedOnce, setAutoGroupedOnce] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest(`/projects/${projectId}/requirements/graph`);
      setGraph(res.data);
      if (!autoGroupedOnce && (res.data?.nodes?.length || 0) > 40) {
        setGrouped(true);
        setAutoGroupedOnce(true);
      }
      setError("");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [projectId, autoGroupedOnce]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => { void load(); });
    return () => window.cancelAnimationFrame(frame);
  }, [load]);

  async function syncNow() {
    setSyncing(true);
    try {
      await apiRequest(`/projects/${projectId}/requirements/graph/sync`, { method: "POST" });
      toast.success("Intent Graph synchronized & reconciled with Neo4j");
      await load();
    } catch (err) {
      toast.error("Sync failed", err.message);
    } finally { setSyncing(false); }
  }

  async function retrySyncOutbox() {
    setSyncing(true);
    try {
      await apiRequest(`/projects/${projectId}/graph/retry-sync`, { method: "POST" });
      toast.success("Graph reconciliation queued", "Orphaned relationships will be cleaned up shortly.");
      await load();
    } catch (err) {
      toast.error("Reconcile failed", err.message);
    } finally { setSyncing(false); }
  }

  const categories = useMemo(() => [...new Set(graph.nodes.map((n) => n.category).filter(Boolean))].sort(), [graph.nodes]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let edges = graph.edges.filter((e) => !relType || e.type === relType);
    let nodes = graph.nodes.filter((n) => (!category || n.category === category) && (!q || `${n.requirementId} ${n.description}`.toLowerCase().includes(q)));
    if (focusId) {
      const adj = new Set([focusId]);
      for (const e of edges) {
        if (e.source === focusId || e.target === focusId) { adj.add(e.source); adj.add(e.target); }
      }
      nodes = graph.nodes.filter((n) => adj.has(n.id));
    }
    const idSet = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => idSet.has(e.source) && idSet.has(e.target));
    return { nodes, edges };
  }, [graph.nodes, graph.edges, search, category, relType, focusId]);

  const flowNodes = useMemo(() => {
    const linkedIds = new Set(filtered.edges.flatMap((e) => [e.source, e.target]));
    const linked = filtered.nodes.filter((n) => linkedIds.has(n.id));
    const standalone = filtered.nodes.filter((n) => !linkedIds.has(n.id))
      .sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.requirementId.localeCompare(b.requirementId));

    const levels = new Map();
    const getLevel = (id, visiting = new Set()) => {
      if (levels.has(id)) return levels.get(id);
      if (visiting.has(id)) return 0;
      const next = new Set(visiting).add(id);
      const deps = filtered.edges.filter((e) => e.source === id && e.type === "depends_on");
      const val = deps.length ? 1 + Math.max(...deps.map((e) => getLevel(e.target, next))) : 0;
      levels.set(id, val);
      return val;
    };

    const rowsByCol = new Map();
    const out = [];
    let maxLinkedY = 0;
    const isDark = theme === "dark";

    for (const node of linked) {
      const col = getLevel(node.id);
      const row = rowsByCol.get(col) || 0;
      rowsByCol.set(col, row + 1);
      const y = row * 165;
      maxLinkedY = Math.max(maxLinkedY, y + 165);
      out.push({
        id: node.id,
        position: { x: col * 320, y },
        data: { label: <div className="graph-node-label"><strong>{node.requirementId}</strong><span>{node.description}</span><small>{node.category}</small></div> },
        style: {
          width: 256,
          border: focusId === node.id ? "2px solid #c5ef72" : "1.5px solid #1c7774",
          borderRadius: 12,
          background: isDark ? "#173234" : "#e9f7f0",
          color: isDark ? "#f1f5f4" : "#123b3d"
        }
      });
    }

    const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(standalone.length || 1))));
    const startY = linked.length ? maxLinkedY + 40 : 0;
    standalone.forEach((node, idx) => {
      out.push({
        id: node.id,
        position: { x: (idx % cols) * 290, y: startY + Math.floor(idx / cols) * 160 },
        data: { label: <div className="graph-node-label"><strong>{node.requirementId}</strong><span>{node.description}</span><small>{node.category}</small></div> },
        style: {
          width: 256,
          border: isDark ? "1px solid #2e4b4d" : "1px solid #cbd9d3",
          borderRadius: 12,
          background: isDark ? "#132123" : "#ffffff",
          color: isDark ? "#e6eeec" : "#172b2b"
        }
      });
    });
    return out;
  }, [filtered, theme, focusId]);

  const flowEdges = useMemo(() => filtered.edges.map((edge) => ({
    id: `${edge.source}-${edge.type}-${edge.target}`,
    source: edge.source,
    target: edge.target,
    label: edge.type,
    type: "smoothstep",
    markerEnd: { type: MarkerType.ArrowClosed, color: edge.type === "conflicts_with" ? "#dc2626" : "#1c7774" },
    style: { stroke: edge.type === "conflicts_with" ? "#dc2626" : edge.type === "related_to" ? "#2563eb" : "#1c7774", strokeWidth: 2 },
    labelStyle: { fill: theme === "dark" ? "#f1f5f4" : "#172b2b", fontSize: 10, fontWeight: 700 },
    labelBgStyle: { fill: theme === "dark" ? "#0f1b1c" : "#f5f7f6", fillOpacity: 0.92 }
  })), [filtered.edges, theme]);

  const groupedGraph = useMemo(() => {
    if (!grouped) return null;
    const isDark = theme === "dark";
    const byCat = new Map();
    for (const node of filtered.nodes) {
      const cat = node.category || "Uncategorized";
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(node);
    }
    const gNodes = [];
    const gEdges = [];
    const catEntries = [...byCat.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(catEntries.length || 1))));
    const reqToGroup = new Map();
    catEntries.forEach(([cat, items], idx) => {
      const groupId = `group:${cat}`;
      const isExpanded = expandedGroups.has(cat);
      const bx = (idx % cols) * 320;
      const by = Math.floor(idx / cols) * 200;
      gNodes.push({
        id: groupId,
        position: { x: bx, y: by },
        data: {
          label: (
            <div className="graph-node-label">
              <strong>{cat}</strong>
              <span>{items.length} approved requirement{items.length === 1 ? "" : "s"}</span>
              <small>{isExpanded ? "Click to collapse" : "Click to expand"}</small>
            </div>
          )
        },
        style: {
          width: 264,
          border: "2px solid #1c7774",
          borderRadius: 14,
          background: isDark ? "#173234" : "#e3f5ef",
          color: isDark ? "#f1f5f4" : "#123b3d"
        }
      });
      if (isExpanded) {
        items.forEach((node, nIdx) => {
          reqToGroup.set(node.id, node.id);
          const childX = bx + 20;
          const childY = by + 115 + nIdx * 140;
          gNodes.push({
            id: node.id,
            position: { x: childX, y: childY },
            data: { label: <div className="graph-node-label"><strong>{node.requirementId}</strong><span>{node.description}</span><small>{node.priority}</small></div> },
            style: {
              width: 244,
              border: isDark ? "1px solid #2e4b4d" : "1px solid #cbd9d3",
              borderRadius: 10,
              background: isDark ? "#132123" : "#ffffff",
              color: isDark ? "#e6eeec" : "#172b2b"
            }
          });
          gEdges.push({
            id: `${groupId}->${node.id}`,
            source: groupId,
            target: node.id,
            type: "smoothstep",
            style: { stroke: "#8aa3a0", strokeDasharray: "4 4", strokeWidth: 1.5 }
          });
        });
      } else {
        for (const node of items) reqToGroup.set(node.id, groupId);
      }
    });
    const seenPairs = new Set();
    for (const edge of filtered.edges) {
      const s = reqToGroup.get(edge.source);
      const t = reqToGroup.get(edge.target);
      if (!s || !t || s === t) continue;
      const key = `${s}-${edge.type}-${t}`;
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);
      gEdges.push({
        id: key,
        source: s,
        target: t,
        label: edge.type,
        type: "smoothstep",
        markerEnd: { type: MarkerType.ArrowClosed, color: edge.type === "conflicts_with" ? "#dc2626" : "#1c7774" },
        style: { stroke: edge.type === "conflicts_with" ? "#dc2626" : edge.type === "related_to" ? "#2563eb" : "#1c7774", strokeWidth: 2 },
        labelStyle: { fill: isDark ? "#f1f5f4" : "#172b2b", fontSize: 10, fontWeight: 700 },
        labelBgStyle: { fill: isDark ? "#0f1b1c" : "#f5f7f6", fillOpacity: 0.92 }
      });
    }
    return { nodes: gNodes, edges: gEdges };
  }, [grouped, filtered, expandedGroups, theme]);

  if (loading) return <LoadingSkeleton rows={4} height={90} />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  const sync = graph.syncStatus;
  const activeFlowNodes = groupedGraph ? groupedGraph.nodes : flowNodes;
  const activeFlowEdges = groupedGraph ? groupedGraph.edges : flowEdges;

  return (
    <div className={`view-stack ${fullscreen ? "graph-fullscreen" : ""}`}>
      <div className="view-header">
        <div>
          <h1>Intent Graph</h1>
          <p className="view-sub">Approved requirements and dependencies synchronized with Neo4j.</p>
        </div>
        <div className="view-actions">
          <span className={`badge badge-${sync?.status === "synced" ? "success" : sync?.status === "failed" ? "danger" : sync?.status === "pending" ? "info" : "warning"}`}>
            {sync?.status === "synced" ? `Synced${sync.lastSyncedAt ? ` · ${new Date(sync.lastSyncedAt).toLocaleTimeString()}` : ""}` : sync?.status === "pending" ? "Sync pending" : sync?.status === "failed" ? "Sync failed" : "Not synced"}
          </span>
          <button type="button" className={`btn ${grouped ? "btn-primary" : "btn-secondary"} btn-sm`} onClick={() => setGrouped((v) => !v)}>
            {grouped ? "Grouped view" : "Group by category"}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={syncing} onClick={retrySyncOutbox}>Reconcile</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFullscreen((v) => !v)}><Icon name="maximize" size={14} /> {fullscreen ? "Exit fullscreen" : "Fullscreen"}</button>
          <button type="button" className="btn btn-primary" disabled={syncing} onClick={syncNow}><Icon name="refresh" size={14} /> {syncing ? "Syncing…" : "Sync Neo4j"}</button>
        </div>
      </div>

      <div className="toolbar-row">
        <input className="input" placeholder="Search requirement ID or text…" value={search} onChange={(e) => { setSearch(e.target.value); setFocusId(""); }} />
        <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {categories.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className="select" value={relType} onChange={(e) => setRelType(e.target.value)}>
          <option value="">All relationships</option>
          <option value="depends_on">depends_on</option>
          <option value="related_to">related_to</option>
          <option value="conflicts_with">conflicts_with</option>
        </select>
        {(focusId || search || category || relType) && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setSearch(""); setCategory(""); setRelType(""); setFocusId(""); setSelected(null); }}>Reset</button>
        )}
      </div>

      {graph.nodes.length === 0 ? (
        <EmptyState icon="graph" title="No approved requirements yet" description="Approve requirements in the Requirements view to populate your Intent Graph." />
      ) : (
        <div className="graph-layout">
          <div className="graph-canvas">
            <div className="graph-legend">
              <span className="legend-pill"><i style={{ background: "#1c7774" }} /> depends_on</span>
              <span className="legend-pill"><i style={{ background: "#2563eb" }} /> related_to</span>
              <span className="legend-pill"><i style={{ background: "#dc2626" }} /> conflicts_with</span>
              <small className="muted">{filtered.nodes.length} nodes · {filtered.edges.length} relationships</small>
            </div>
            <div className="requirement-flow" style={{ height: fullscreen ? "72vh" : "560px" }}>
              <ReactFlow
                forceColorMode={theme === "dark" ? "dark" : "light"}
                nodes={activeFlowNodes}
                edges={activeFlowEdges}
                fitView
                nodesDraggable={false}
                nodesConnectable={false}
                onNodeClick={(_, node) => {
                  if (String(node.id).startsWith("group:")) {
                    const cat = String(node.id).slice("group:".length);
                    setExpandedGroups((prev) => {
                      const next = new Set(prev);
                      if (next.has(cat)) next.delete(cat);
                      else next.add(cat);
                      return next;
                    });
                    return;
                  }
                  setSelected(graph.nodes.find((n) => n.id === node.id) || null);
                }}
              >
                <Background gap={20} />
                <Controls />
                <MiniMap />
              </ReactFlow>
            </div>
          </div>

          {selected && (
            <aside className="panel graph-detail-card">
              <div className="panel-head">
                <span className="req-id-chip">{selected.requirementId}</span>
                <button type="button" className="icon-btn" onClick={() => setSelected(null)} aria-label="Close detail"><Icon name="close" size={14} /></button>
              </div>
              <p className="small-text">{selected.description}</p>
              <div className="chip-row" style={{ marginBottom: 12 }}>
                <span className="badge badge-neutral">{selected.category}</span>
                <span className="badge badge-neutral">{selected.priority}</span>
              </div>
              <div className="view-actions">
                <button type="button" className="btn btn-secondary btn-xs" onClick={() => setFocusId(selected.id)}>Focus connections</button>
                <button type="button" className="btn btn-primary btn-xs" onClick={() => onOpenRequirement?.(selected.id)}>Open in Requirements</button>
              </div>
            </aside>
          )}
        </div>
      )}
    </div>
  );
}
