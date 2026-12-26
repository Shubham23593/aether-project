"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Icon from "../../../components/Icon";
import { useToast } from "../../../components/ToastProvider";
import { apiRequest, clearToken, getToken } from "../../../lib/api";

const STEPS = [
  "Project info",
  "Project type",
  "Upload docs",
  "Processing",
  "Summary"
];

export default function NewProjectPage() {
  const router = useRouter();
  const toast = useToast();
  const [step, setStep] = useState(0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [projectType, setProjectType] = useState("existing");
  const [files, setFiles] = useState([]);
  const [createdProject, setCreatedProject] = useState(null);
  const [statusNote, setStatusNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (!getToken()) router.replace("/login"); }, [router]);

  async function createAndProcess() {
    setBusy(true);
    try {
      let project = createdProject;
      if (!project) {
        const res = await apiRequest("/projects", {
          method: "POST",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim(),
            status: "active"
          })
        });
        project = res.data.project;
        setCreatedProject(project);
      }

      if (files.length > 0) {
        setStep(3);
        let ok = 0;
        for (const file of files) {
          setStatusNote(`Uploading ${file.name}…`);
          const form = new FormData();
          form.append("file", file);
          try {
            const up = await apiRequest(`/projects/${project._id}/documents`, { method: "POST", body: form });
            await apiRequest(`/projects/${project._id}/documents/${up.data._id}/process`, {
              method: "POST",
              body: JSON.stringify({ mode: "extract" })
            }).catch(() => undefined);
            ok++;
          } catch (err) {
            toast.warning(`Skipped ${file.name}`, err.message);
          }
        }
        setStatusNote(`${ok} document(s) uploaded and queued for background processing.`);
      } else {
        setStatusNote("Project created without initial documents. You can upload anytime.");
      }
      setStep(4);
      toast.success("Project created!");
    } catch (err) {
      toast.error("Could not create project", err.message);
      if (/token|authentication/i.test(err.message)) { clearToken(); router.replace("/login"); }
    } finally { setBusy(false); }
  }

  return (
    <div className="dash-shell">
      <header className="ws-topbar dash-topbar">
        <Link className="ws-brand" href="/dashboard">
          <span className="brand-mark"><Icon name="spark" size={16} /></span>
          <span>Aether</span>
        </Link>
        <Link className="btn btn-secondary btn-sm" href="/dashboard">Back to Projects</Link>
      </header>

      <main className="wizard-wrap">
        <div className="stepper-row">
          {STEPS.map((label, idx) => (
            <div key={label} className={`stepper-item ${idx === step ? "active" : idx < step ? "done" : ""}`}>
              <span className="stepper-num">{idx < step ? <Icon name="check" size={12} /> : idx + 1}</span>
              <span>{label}</span>
            </div>
          ))}
        </div>

        <section className="panel wizard-panel">
          {step === 0 && (
            <div className="form-grid">
              <h1>Create a project</h1>
              <p className="view-sub">Give your workspace a clear name and short description.</p>
              <label className="field"><span>Project name</span><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. ShopWise E-Commerce" maxLength={100} required /></label>
              <label className="field"><span>Description <small className="muted">(optional)</small></span><textarea className="textarea" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What are you building?" maxLength={1000} /></label>
              <div className="wizard-actions">
                <span />
                <button type="button" className="btn btn-primary" disabled={!name.trim()} onClick={() => setStep(1)}>Next <Icon name="arrow" size={14} /></button>
              </div>
            </div>
          )}

          {step === 1 && (
            <div className="form-grid">
              <h1>Choose project type</h1>
              <p className="view-sub">This helps guide your setup checklist inside the workspace. You can connect GitHub later.</p>
              <div className="type-grid">
                <button type="button" className={`type-card ${projectType === "new" ? "active" : ""}`} onClick={() => setProjectType("new")}>
                  <Icon name="spark" size={20} />
                  <strong>New project</strong>
                  <small>Starting from documents and requirements before writing code.</small>
                </button>
                <button type="button" className={`type-card ${projectType === "existing" ? "active" : ""}`} onClick={() => setProjectType("existing")}>
                  <Icon name="code" size={20} />
                  <strong>Existing codebase</strong>
                  <small>Already have a GitHub repository you want to analyze and trace.</small>
                </button>
              </div>
              <div className="wizard-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setStep(0)}>Back</button>
                <button type="button" className="btn btn-primary" onClick={() => setStep(2)}>Next <Icon name="arrow" size={14} /></button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="form-grid">
              <h1>Upload initial documents</h1>
              <p className="view-sub">Optional: add PDF, DOCX, TXT, or Markdown specs now, or skip and upload later.</p>
              <input className="input" type="file" multiple accept=".pdf,.docx,.txt,.md" onChange={(e) => setFiles(Array.from(e.target.files || []))} />
              {files.length > 0 && (
                <ul className="simple-list">
                  {files.map((f) => <li key={f.name}><Icon name="doc" size={14} /> {f.name} <small className="muted">({Math.max(1, Math.ceil(f.size / 1024))} KB)</small></li>)}
                </ul>
              )}
              <div className="wizard-actions">
                <button type="button" className="btn btn-secondary" onClick={() => setStep(1)}>Back</button>
                <div className="view-actions">
                  <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => { setFiles([]); void createAndProcess(); }}>Skip &amp; create</button>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={createAndProcess}>{busy ? "Creating…" : "Create & start"}</button>
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="form-grid" style={{ textAlign: "center", padding: "32px 0" }}>
              <Icon name="refresh" size={28} />
              <h2>Setting up your workspace…</h2>
              <p className="muted">{statusNote || "Preparing background jobs…"}</p>
            </div>
          )}

          {step === 4 && createdProject && (
            <div className="form-grid">
              <h1>Setup complete</h1>
              <p className="view-sub">{statusNote}</p>
              <div className="alert-strip alert-info">
                <Icon name="check" size={16} />
                <span><b>{createdProject.name}</b> is ready. GitHub and VS Code can be connected anytime from Integrations.</span>
              </div>
              <div className="wizard-actions">
                <Link className="btn btn-secondary" href="/dashboard">All projects</Link>
                <button type="button" className="btn btn-primary" onClick={() => router.push(`/projects/${createdProject._id}?view=overview`)}>
                  Open workspace <Icon name="arrow" size={14} />
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
