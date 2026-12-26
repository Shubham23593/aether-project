"use client";

import Link from "next/link";
import Icon from "./Icon";

export function buildProjectNotifications({ projectId, project, documents = [], requirements = [], validation = null, connection = null, codebaseStatus = null }) {
  const alerts = [];
  const approvedCount = requirements.filter((item) => item.status === "accepted").length;
  const pendingCount = requirements.filter((item) => item.status === "pending_review").length;
  const indexedCount = documents.filter((doc) => doc.activeChunkGeneration).length;
  const traces = codebaseStatus?.traces || [];
  const pendingTraces = traces.filter((trace) => (trace.status || "pending_review") === "pending_review").length;
  const duplicates = (validation?.requirements || []).filter((item) => item.duplicates?.length > 0).length;
  const findings = (validation?.requirements || []).filter((item) => item.findings?.length > 0).length;

  if (!documents.length) {
    alerts.push({
      id: "phase1-no-docs",
      tone: "warning",
      title: "Phase 1: Upload your project document",
      body: "Upload your SRS, PRD, or TXT notes so Aether can extract requirements.",
      href: `/projects/${projectId}#documents`,
      actionLabel: "Upload document"
    });
  } else if (!requirements.length) {
    alerts.push({
      id: `phase1-extract-${documents.length}`,
      tone: "info",
      title: "Phase 1: Ready to extract requirements",
      body: `${documents.length} document${documents.length === 1 ? "" : "s"} uploaded. Select it and click Extract requirements.`,
      href: `/projects/${projectId}#documents`,
      actionLabel: "Go to documents"
    });
  }

  if (documents.length > 0 && indexedCount === 0) {
    alerts.push({
      id: `phase1-not-indexed-${documents.length}`,
      tone: "info",
      title: "Document Q&A not indexed yet",
      body: "Click Index on your uploaded document to enable 'Ask your project documents' (works on local MongoDB & Atlas).",
      href: `/projects/${projectId}#rag`,
      actionLabel: "View Q&A section"
    });
  }

  if (pendingCount > 0) {
    alerts.push({
      id: `phase2-pending-${pendingCount}`,
      tone: "warning",
      title: `Phase 2: ${pendingCount} requirement${pendingCount === 1 ? "" : "s"} waiting for review`,
      body: "Approve valid requirements, edit unclear ones, or reject duplicates. Dependencies must be approved first.",
      href: `/projects/${projectId}/requirements`,
      actionLabel: "Review requirements"
    });
  }

  if (duplicates > 0 || findings > 0) {
    alerts.push({
      id: `phase2-findings-${duplicates}-${findings}`,
      tone: "info",
      title: "Check quality findings & possible duplicates",
      body: `${findings} item(s) have quality hints and ${duplicates} possible duplicate(s) were spotted.`,
      href: `/projects/${projectId}/requirements`,
      actionLabel: "Inspect findings"
    });
  }

  if (approvedCount > 0 && !project?.graphProjectionRequested) {
    alerts.push({
      id: `phase2-sync-${approvedCount}`,
      tone: "warning",
      title: "Phase 2: Sync Approved Graph to Neo4j",
      body: `You have ${approvedCount} approved requirement(s). Sync them before linking GitHub code.`,
      href: `/projects/${projectId}/requirements?tab=graph`,
      actionLabel: "Open Approved Graph"
    });
  }

  if (approvedCount > 0 && !connection) {
    alerts.push({
      id: "phase3-connect-github",
      tone: "info",
      title: "Phase 3: Connect your GitHub repository",
      body: "Link your project repo so Aether can read code structure and check requirement coverage.",
      href: `/projects/${projectId}#codebase`,
      actionLabel: "Connect GitHub"
    });
  }

  if (connection && (!codebaseStatus || ["not_started", "failed"].includes(codebaseStatus.status))) {
    alerts.push({
      id: `phase3-analysis-${codebaseStatus?.status || "new"}`,
      tone: codebaseStatus?.status === "failed" ? "error" : "warning",
      title: codebaseStatus?.status === "failed" ? "Phase 3: Codebase analysis failed" : "Phase 3: Run codebase analysis",
      body: codebaseStatus?.message || `${connection.fullName} is connected. Start analysis to build its Codebase Graph.`,
      href: `/projects/${projectId}#codebase`,
      actionLabel: "Open codebase section"
    });
  }

  if (codebaseStatus?.status === "complete" && codebaseStatus?.graphAvailable && traces.length === 0 && approvedCount > 0) {
    alerts.push({
      id: `phase3-suggest-traces-${codebaseStatus.commitSha || "latest"}`,
      tone: "info",
      title: "Phase 3: Suggest requirement-to-code links",
      body: "Your Codebase Graph is ready. Click 'Suggest intent links' to match requirements with code symbols.",
      href: `/projects/${projectId}#codebase`,
      actionLabel: "Go to code links"
    });
  }

  if (pendingTraces > 0) {
    alerts.push({
      id: `phase3-review-traces-${pendingTraces}`,
      tone: "warning",
      title: `Phase 3: ${pendingTraces} code link${pendingTraces === 1 ? "" : "s"} pending review`,
      body: "Accept correct matches or reject false matches to keep the Neo4j graph accurate.",
      href: `/projects/${projectId}#codebase`,
      actionLabel: "Review links"
    });
  }

  return alerts;
}

export default function ProjectJourney({
  projectId,
  project,
  documents = [],
  requirements = [],
  connection = null,
  codebaseStatus = null,
  compact = false
}) {
  const approvedCount = requirements.filter((item) => item.status === "accepted").length;
  const pendingCount = requirements.filter((item) => item.status === "pending_review").length;
  const synced = Boolean(project?.graphProjectionRequested);
  const analysisDone = codebaseStatus?.status === "complete" && Boolean(codebaseStatus?.graphAvailable);
  const traces = codebaseStatus?.traces || [];
  const pendingTraces = traces.filter((trace) => (trace.status || "pending_review") === "pending_review").length;
  const acceptedTraces = traces.filter((trace) => trace.status === "accepted").length;

  const phase1Done = documents.length > 0 && requirements.length > 0;
  const phase2Done = approvedCount > 0 && synced;
  const phase3Done = Boolean(connection) && analysisDone && acceptedTraces > 0 && pendingTraces === 0;

  let nextStep = {
    label: "All active phases complete!",
    detail: "Phases 1–3 are ready. Future phases (VS Code extension, PR checks, Jira/Slack) are not yet built.",
    href: `/projects/${projectId}#codebase`,
    cta: "Inspect codebase"
  };

  if (!documents.length) {
    nextStep = {
      label: "Step 1: Upload your SRS or project PDF",
      detail: "Go to 'Phase 1: Documents' below and upload a PDF, DOCX, TXT, or MD file describing what you are building.",
      href: `/projects/${projectId}#documents`,
      cta: "Upload document"
    };
  } else if (!requirements.length) {
    nextStep = {
      label: "Step 1: Extract requirements from your document",
      detail: "Tick the checkbox next to your uploaded document and click 'Extract requirements'. AI takes ~1–3 minutes.",
      href: `/projects/${projectId}#documents`,
      cta: "Go to documents"
    };
  } else if (approvedCount === 0) {
    nextStep = {
      label: "Step 2: Approve your first requirements",
      detail: "Open the Requirement Workspace, check AI suggestions, edit if needed, and click Approve.",
      href: `/projects/${projectId}/requirements`,
      cta: "Open Requirement Workspace"
    };
  } else if (!synced) {
    nextStep = {
      label: "Step 2: Sync Approved Graph to Neo4j",
      detail: "Open the Approved Graph tab and click 'Sync to Neo4j' so Phase 3 can link requirements to code.",
      href: `/projects/${projectId}/requirements?tab=graph`,
      cta: "Open Approved Graph"
    };
  } else if (!connection) {
    nextStep = {
      label: "Step 3: Connect your GitHub repository",
      detail: "Click 'Select from connected GitHub' (if already installed) or 'Connect GitHub' (first time) below.",
      href: `/projects/${projectId}#codebase`,
      cta: "Connect GitHub"
    };
  } else if (!analysisDone) {
    nextStep = {
      label: codebaseStatus?.status === "running" ? "Step 3: Codebase analysis is running…" : "Step 3: Start Codebase Analysis",
      detail: codebaseStatus?.status === "running"
        ? "Please wait while Aether parses your repository files and builds the Neo4j Codebase Graph."
        : "Click 'Start Codebase Analysis' to read your functions, files, APIs, and imports.",
      href: `/projects/${projectId}#codebase-intelligence`,
      cta: "Open Codebase section"
    };
  } else if (traces.length === 0) {
    nextStep = {
      label: "Step 3: Suggest intent-to-code links",
      detail: "Click 'Suggest intent links' so Aether matches your approved requirements with functions and routes.",
      href: `/projects/${projectId}#codebase-intelligence`,
      cta: "Suggest links"
    };
  } else if (pendingTraces > 0) {
    nextStep = {
      label: `Step 3: Review ${pendingTraces} suggested code link${pendingTraces === 1 ? "" : "s"}`,
      detail: "Accept real matches and reject false ones in the Suggested Intent Links list below.",
      href: `/projects/${projectId}#codebase-intelligence`,
      cta: "Review links"
    };
  }

  const steps = [
    {
      num: "01",
      title: "Upload & Extract",
      desc: "Add your SRS/PRD PDF and let AI list requirements.",
      meta: documents.length ? `${documents.length} doc(s) · ${requirements.length} req(s)` : "No documents yet",
      state: phase1Done ? "done" : "active",
      href: `/projects/${projectId}#documents`
    },
    {
      num: "02",
      title: "Review & Intent Graph",
      desc: "Approve requirements, link dependencies, sync Neo4j.",
      meta: `${approvedCount} approved · ${pendingCount} pending${synced ? " · Synced" : ""}`,
      state: phase2Done ? "done" : phase1Done ? "active" : "next",
      href: `/projects/${projectId}/requirements`
    },
    {
      num: "03",
      title: "GitHub & Code Map",
      desc: "Connect repo, analyze code, verify intent links.",
      meta: connection ? (analysisDone ? `${acceptedTraces} accepted · ${pendingTraces} pending` : `${connection.repoName || connection.fullName}`) : "Not connected",
      state: phase3Done ? "done" : phase2Done ? "active" : "next",
      href: `/projects/${projectId}#codebase`
    }
  ];

  return (
    <section className={`journey-card ${compact ? "journey-compact" : ""}`} aria-label="Project progress roadmap">
      <div className="journey-top">
        <div>
          <p className="eyebrow">YOUR 3-STEP WORKFLOW</p>
          <h2>{nextStep.label}</h2>
          <p className="journey-detail">{nextStep.detail}</p>
        </div>
        <Link className="button-primary journey-cta" href={nextStep.href}>
          {nextStep.cta} <Icon name="arrow" size={15} />
        </Link>
      </div>

      <div className="journey-steps">
        {steps.map((step) => (
          <Link key={step.num} href={step.href} className={`journey-step journey-${step.state}`}>
            <div className="journey-step-head">
              <span className="journey-num">{step.state === "done" ? <Icon name="check" size={15} /> : step.num}</span>
              <span className="journey-state">{step.state === "done" ? "Done" : step.state === "active" ? "Current step" : "Up next"}</span>
            </div>
            <strong>{step.title}</strong>
            {!compact && <p>{step.desc}</p>}
            <small>{step.meta}</small>
          </Link>
        ))}
      </div>

      {!compact && (
        <details className="guide-box">
          <summary><Icon name="help" size={15} /> New to Aether? Read the 1-minute beginner guide (simple explanation)</summary>
          <div className="guide-grid">
            <div>
              <strong>What does Aether do?</strong>
              <p>It checks whether your actual GitHub code matches what your project document (SRS/PRD) asked for.</p>
            </div>
            <div>
              <strong>Extract vs Index (Phase 1)</strong>
              <p><b>Extract requirements</b> turns your PDF into a checklist of features. <b>Index</b> prepares the PDF for the Q&amp;A search box at the bottom.</p>
            </div>
            <div>
              <strong>Why &ldquo;Approve dependencies first&rdquo;? (Phase 2)</strong>
              <p>If <code>REQ-077</code> says <code>depends_on REQ-061</code>, click the <code>REQ-061</code> chip and approve it first. Then approve <code>REQ-077</code>.</p>
            </div>
            <div>
              <strong>Sync to Neo4j &amp; Trace Links (Phase 3)</strong>
              <p><b>Sync to Neo4j</b> saves your approved checklist as a graph. <b>Suggest intent links</b> matches those items to real functions in GitHub — you click Accept or Reject.</p>
            </div>
          </div>
        </details>
      )}
    </section>
  );
}
