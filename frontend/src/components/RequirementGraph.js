"use client";

import { ReactFlow, Background, Controls, MiniMap, MarkerType } from "@xyflow/react";
import "@xyflow/react/dist/style.css";

function layoutNodes(nodes, edges) {
  const connectedIds = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  const linked = nodes.filter((node) => connectedIds.has(node.id));
  const standalone = nodes
    .filter((node) => !connectedIds.has(node.id))
    .sort((a, b) => (a.category || "").localeCompare(b.category || "") || a.requirementId.localeCompare(b.requirementId));

  const levels = new Map();
  function level(id, visiting = new Set()) {
    if (levels.has(id)) return levels.get(id);
    if (visiting.has(id)) return 0;
    const next = new Set(visiting).add(id);
    const dependencies = edges.filter((edge) => edge.source === id && edge.type === "depends_on");
    const value = dependencies.length ? 1 + Math.max(...dependencies.map((edge) => level(edge.target, next))) : 0;
    levels.set(id, value);
    return value;
  }

  const rowsByCol = new Map();
  const positioned = [];
  let maxLinkedY = 0;

  for (const node of linked) {
    const column = level(node.id);
    const row = rowsByCol.get(column) || 0;
    rowsByCol.set(column, row + 1);
    const y = row * 170;
    maxLinkedY = Math.max(maxLinkedY, y + 170);
    positioned.push({
      id: node.id,
      position: { x: column * 320, y },
      data: {
        label: (
          <div className="graph-node-label">
            <strong>{node.requirementId}</strong>
            <span>{node.description}</span>
            <small>{node.category}</small>
          </div>
        )
      },
      sourcePosition: "left",
      targetPosition: "right",
      style: {
        width: 256,
        border: "1.5px solid #2b7b6f",
        borderRadius: 12,
        background: "#e9f7f0",
        color: "#133438",
        boxShadow: "0 4px 12px rgba(19, 52, 56, 0.08)"
      }
    });
  }

  const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(standalone.length || 1))));
  const startY = linked.length ? maxLinkedY + 40 : 0;

  standalone.forEach((node, index) => {
    const col = index % cols;
    const row = Math.floor(index / cols);
    positioned.push({
      id: node.id,
      position: { x: col * 290, y: startY + row * 165 },
      data: {
        label: (
          <div className="graph-node-label">
            <strong>{node.requirementId}</strong>
            <span>{node.description}</span>
            <small>{node.category}</small>
          </div>
        )
      },
      sourcePosition: "left",
      targetPosition: "right",
      style: {
        width: 256,
        border: "1px solid #9abdb0",
        borderRadius: 12,
        background: "#ffffff",
        color: "#133438",
        boxShadow: "0 4px 12px rgba(19, 52, 56, 0.05)"
      }
    });
  });

  return positioned;
}

export default function RequirementGraph({ graph, onSelect }) {
  if (!graph.nodes.length) {
    return (
      <div className="empty-state">
        <h3>No approved requirements yet</h3>
        <p>Switch to the <b>Review</b> tab and click <b>Approve</b> on requirements to see them appear in this visual graph.</p>
      </div>
    );
  }

  const nodes = layoutNodes(graph.nodes, graph.edges);
  const edges = graph.edges.map((edge) => ({
    id: `${edge.source}-${edge.type}-${edge.target}`,
    source: edge.source,
    target: edge.target,
    label: edge.type,
    type: "smoothstep",
    markerEnd: { type: MarkerType.ArrowClosed, color: edge.type === "conflicts_with" ? "#b45345" : "#1c7774" },
    style: {
      stroke: edge.type === "conflicts_with" ? "#b45345" : edge.type === "related_to" ? "#4a789c" : "#1c7774",
      strokeWidth: 2
    },
    labelStyle: { fill: "#133438", fontSize: 10, fontWeight: 700 },
    labelBgStyle: { fill: "#f6f8f5", fillOpacity: 0.92 }
  }));

  const unlinkedCount = graph.nodes.filter((n) => !graph.edges.some((e) => e.source === n.id || e.target === n.id)).length;

  return (
    <div>
      <div className="graph-legend">
        <span className="legend-pill legend-depends"><i /> depends_on (must approve target first)</span>
        <span className="legend-pill legend-related"><i /> related_to</span>
        <span className="legend-pill legend-conflict"><i /> conflicts_with</span>
        <small>Click any box to edit it or map links.{unlinkedCount === graph.nodes.length ? " (No links yet — shown in a neat grid.)" : ""}</small>
      </div>
      <div className="requirement-flow">
        <ReactFlow
          forceColorMode="light"
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          onNodeClick={(_, node) => onSelect(node.id)}
          nodesDraggable={false}
          nodesConnectable={false}
        >
          <Background color="#d3e0d8" gap={20} />
          <Controls />
          <MiniMap nodeColor={(node) => (node.style?.background === "#e9f7f0" ? "#1c7774" : "#9abdb0")} maskColor="rgba(246,248,245,0.65)" />
        </ReactFlow>
      </div>
    </div>
  );
}
