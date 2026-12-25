import Link from "next/link";
import Icon from "../components/Icon";

export default function HomePage() {
  return (
    <main className="public-home">
      <header className="topbar public-topbar">
        <Link className="brand" href="/"><span className="brand-mark"><Icon name="spark" /></span>Aether</Link>
        <nav className="public-nav" aria-label="Main navigation">
          <a href="#about">About</a><a href="#features">What it does</a><a href="#how-it-works">How to use</a><a href="#contact">Start</a>
        </nav>
        <div className="public-actions"><Link className="public-signin" href="/login">Sign in</Link><Link className="button-teal" href="/register">Get started <Icon name="arrow" size={15} /></Link></div>
      </header>

      <section className="public-hero" id="about">
        <div className="public-hero-copy">
          <p className="eyebrow eyebrow-light"><span className="live-dot" />SIMPLE GUIDE · PLAN TO CODE</p>
          <h1>Check if your code matches your <span>project plan.</span></h1>
          <p className="public-lead">Upload your SRS/PRD document, approve the checklist of requirements Aether extracts, and connect your GitHub repo to map real code back to every requirement — all step by step.</p>
          <div className="hero-actions"><Link className="button-primary" href="/register">Create a project <Icon name="arrow" size={16} /></Link><a className="button-glass" href="#how-it-works"><Icon name="play" size={15} /> See the 3 steps</a></div>
          <div className="public-trust"><span><Icon name="shield" size={15} /> You approve every AI suggestion</span><span><Icon name="check" size={15} /> Built for students &amp; teams</span></div>
        </div>
        <div className="public-hero-visual" aria-label="Aether 3-step workflow preview">
          <div className="orbit orbit-one" /><div className="orbit orbit-two" />
          <div className="public-document-card"><div className="public-card-label"><Icon name="file" size={14} /> LIVE WORKFLOW</div><h3>ShopWise App</h3><p>See every phase clearly from upload to code links.</p>
            <div className="public-file-row"><span className="public-file-icon"><Icon name="doc" size={16} /></span><span><b>1. Project SRS PDF</b><small>Upload &amp; extract requirements</small></span><Icon name="check" size={16} className="public-check" /></div>
            <div className="public-file-row"><span className="public-file-icon"><Icon name="check" size={16} /></span><span><b>2. Requirement Graph</b><small>Approve items &amp; sync to Neo4j</small></span><Icon name="check" size={16} className="public-check" /></div>
            <div className="public-file-row"><span className="public-file-icon"><Icon name="github" size={16} /></span><span><b>3. GitHub Code Map</b><small>Match functions to requirements</small></span><Icon name="check" size={16} className="public-check" /></div>
            <div className="public-progress"><span /></div><div className="public-progress-label"><span>Phases 1–3 available</span><b>Ready to use</b></div>
          </div>
          <div className="public-float-card"><span className="feature-icon"><Icon name="spark" /></span><span><b>No guesswork</b><small>Guided Next-Step banner inside</small></span></div>
          <div className="public-number-card"><strong>03</strong><span>Clear steps</span></div>
        </div>
      </section>

      <section className="public-feature-band" id="features">
        <div className="public-section-title"><p className="eyebrow">WHY AETHER EXISTS</p><h2>From a long PDF document<br />to a real code checklist.</h2><p>Every term is explained right inside the app, so even a first-time student can follow the flow without confusion.</p></div>
        <div className="public-feature-grid">
          <article className="public-feature"><span className="feature-icon"><Icon name="folder" /></span><h3>Phase 1 · Documents &amp; AI</h3><p>Upload your PRD, SRS, or TXT notes. AI extracts clean, numbered requirements with source page quotes.</p></article>
          <article className="public-feature"><span className="feature-icon"><Icon name="check" /></span><h3>Phase 2 · Review &amp; Intent Graph</h3><p>Approve, edit, or reject suggestions. Connect dependencies and sync your approved map to Neo4j.</p></article>
          <article className="public-feature"><span className="feature-icon"><Icon name="github" /></span><h3>Phase 3 · GitHub &amp; Code Map</h3><p>Connect your GitHub repo to scan JS/TS, Python, and Java code and review requirement-to-code link suggestions.</p></article>
        </div>
      </section>

      <section className="public-how" id="how-it-works">
        <div className="how-intro"><p className="eyebrow">HOW TO USE AETHER</p><h2>Follow these 4 easy steps.</h2><p>Once you sign in, a live progress bar and notification bell always tell you what to click next. Phases 4–10 (VS Code extension, PR checks, Jira &amp; Slack) are planned next.</p><Link className="text-link" href="/register">Start your first project <Icon name="arrow" size={15} /></Link></div>
        <div className="how-steps">
          <article className="how-step"><span className="step-number">01</span><div><h3>Create a project workspace</h3><p>Enter your project name (e.g., ShopWise) and a one-line description of what you are building.</p></div><Icon name="chevron" size={18} /></article>
          <article className="how-step"><span className="step-number">02</span><div><h3>Upload your document &amp; extract requirements</h3><p>Upload a PDF, DOCX, TXT, or Markdown file. Click Extract so AI pulls out requirements for you (takes 1–3 minutes).</p></div><Icon name="chevron" size={18} /></article>
          <article className="how-step"><span className="step-number">03</span><div><h3>Approve requirements &amp; sync the graph</h3><p>Check each requirement in the Requirement Workspace, approve dependencies first, then click Sync to Neo4j.</p></div><Icon name="chevron" size={18} /></article>
          <article className="how-step"><span className="step-number">04</span><div><h3>Connect GitHub &amp; review code links</h3><p>Link your repository, run Codebase Analysis, click Suggest intent links, and Accept or Reject each matched function.</p></div><Icon name="chevron" size={18} /></article>
        </div>
      </section>

      <section className="public-cta" id="contact"><div><p className="eyebrow eyebrow-light">READY TO TRY IT?</p><h2>Create your workspace and follow Step 1 to Step 3.</h2><p>Everything is guided with live notifications and plain-English hints.</p></div><Link className="button-primary" href="/register">Build your project space <Icon name="arrow" size={16} /></Link></section>
      <footer className="public-footer"><Link className="brand" href="/"><span className="brand-mark"><Icon name="spark" /></span>Aether</Link><span>Turn project documents into clear, code-linked requirements.</span><div><a href="#about">About</a><a href="#features">Features</a><Link href="/login">Sign in</Link></div><small>© {new Date().getFullYear()} Aether</small></footer>
    </main>
  );
}
