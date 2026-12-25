"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Icon from "../../../components/Icon";
import { useToast } from "../../../components/ToastProvider";
import { apiRequest, clearToken, getToken } from "../../../lib/api";

export default function NewProjectPage() {
  const router = useRouter();
  const toast = useToast();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => { if (!getToken()) router.replace("/login"); }, [router]);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const result = await apiRequest("/projects", { method: "POST", body: JSON.stringify({ name, description, status: "draft" }) });
      toast.success("Project created!", "Next: upload your SRS, PRD, or project notes.");
      router.push(`/projects/${result.data.project._id}/setup`);
    } catch (requestError) {
      setError(requestError.message);
      toast.error("Could not create project", requestError.message);
      if (/token|authentication/i.test(requestError.message)) { clearToken(); router.replace("/login"); }
    } finally { setSaving(false); }
  }

  return <main className="wizard-shell">
    <header className="topbar">
      <Link className="brand" href="/dashboard"><span className="brand-mark"><Icon name="spark" /></span>Aether</Link>
      <Link className="topbar-link" href="/dashboard">Back to dashboard</Link>
      <span />
    </header>
    <section className="wizard-content">
      <Link className="back-link" href="/dashboard">← Back to dashboard</Link>
      <div className="wizard-progress-labeled">
        <span className="current"><b>01</b> Name project</span>
        <i />
        <span><b>02</b> Add docs</span>
        <i />
        <span><b>03</b> Review &amp; finish</span>
      </div>
      <p className="eyebrow">NEW PROJECT · SETUP STEP 1 OF 3</p>
      <h1>Name your project</h1>
      <p className="wizard-intro">Create one workspace for your college or team project. Next, you&rsquo;ll upload your SRS/PRD document so AI can extract requirements automatically.</p>
      <div className="guide-inline">
        <Icon name="info" size={16} />
        <p><b>Example:</b> Name = <i>ShopWise E-Commerce</i>, Description = <i>Online store with login, cart, payment checkout, and admin product management.</i></p>
      </div>
      <form className="wizard-form" onSubmit={submit}>
        <label>Project name
          <input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="For example, ShopWise E-Commerce" maxLength={100} required />
        </label>
        <label>What are you building? <span className="muted">Optional — helps AI ask smarter questions</span>
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Write 1–2 sentences about what users can do in your app or website." maxLength={1000} rows={4} />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="button-teal" disabled={saving}>{saving ? "Creating…" : "Create & go to Step 2 (Documents)"}<Icon name="arrow" size={16} /></button>
      </form>
    </section>
  </main>;
}
