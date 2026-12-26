"use client";

import Link from "next/link";
import { useState } from "react";
import Icon from "../components/Icon";

const features = [
  {
    icon: "doc",
    title: "Document Intelligence",
    description:
      "Transform PRDs, SRS documents and technical specifications into structured requirements with AI-powered extraction and source-cited answers.",
    tag: "AI & RAG",
  },
  {
    icon: "listCheck",
    title: "Requirement Management",
    description:
      "Review, approve and version requirements with intelligent validation, acceptance criteria and dependency management.",
    tag: "HUMAN APPROVAL",
  },
  {
    icon: "graph",
    title: "Intent Graph",
    description:
      "Visualize relationships between requirements, architecture decisions and project constraints in an interactive knowledge graph.",
    tag: "KNOWLEDGE GRAPH",
  },
  {
    icon: "code",
    title: "Codebase Intelligence",
    description:
      "Understand repository architecture, explore dependencies and trace requirements to actual functions and source files.",
    tag: "GITHUB",
  },
  {
    icon: "spark",
    title: "Live Development Activity",
    description:
      "Connect your VS Code workspace and follow file changes, development sessions and related requirements in real time.",
    tag: "VS CODE",
  },
  {
    icon: "shield",
    title: "Controlled Context",
    description:
      "Keep project knowledge organized with approved requirements, version history and explicit control over development tracking.",
    tag: "PROJECT CONTROL",
  },
];

const workflow = [
  {
    title: "Upload your specifications",
    description:
      "Bring your PRDs, SRS documents and architecture notes into a unified project workspace.",
  },
  {
    title: "Review project requirements",
    description:
      "Refine AI-extracted requirements, resolve ambiguities and approve your project intent.",
  },
  {
    title: "Connect your codebase",
    description:
      "Analyze your GitHub repository and discover relationships between requirements and code.",
  },
  {
    title: "Follow development activity",
    description:
      "Pair VS Code and monitor implementation changes as your project evolves.",
  },
];

const requirements = [
  {
    id: "REQ-001",
    title: "User authentication",
    file: "auth.service.ts",
    symbol: "authenticateUser()",
  },
  {
    id: "REQ-002",
    title: "Stock validation",
    file: "inventory.ts",
    symbol: "validateStock()",
  },
  {
    id: "REQ-003",
    title: "Order confirmation",
    file: "orders.ts",
    symbol: "confirmOrder()",
  },
];

export default function HomePage() {
  const [activeStep, setActiveStep] = useState(0);
  const [selected, setSelected] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <main className="aether-home">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Instrument+Serif:ital@1&display=swap');

        .aether-home {
          --mint: #7fffd4;
          --green: #49e6b1;
          --background: #060a0b;
          --surface: #0d1416;
          --border: rgba(255,255,255,.09);
          --muted: #94a3a5;

          min-height: 100vh;
          background: var(--background);
          color: #f7faf9;
          font-family: 'Inter', sans-serif;
          overflow: hidden;
          position: relative;
          isolation: isolate;
          -webkit-font-smoothing: antialiased;
        }

        .aether-home *,
        .aether-home *::before,
        .aether-home *::after {
          box-sizing: border-box;
        }

        .aether-home h1,
        .aether-home h2,
        .aether-home h3,
        .aether-home p {
          margin: 0;
          color: inherit;
        }

        .aether-home a {
          color: inherit;
          text-decoration: none;
        }

        .aether-home button {
          font: inherit;
          color: inherit;
          cursor: pointer;
        }

        .aether-home a:focus-visible,
        .aether-home button:focus-visible {
          outline: 2px solid var(--mint);
          outline-offset: 5px;
        }

        .aether-home section[id] {
          scroll-margin-top: 90px;
        }

        .ah-container {
          width: min(1180px, 89%);
          margin-inline: auto;
        }

        .ah-navbar {
          position: relative;
          z-index: 20;
          width: min(1280px, 90%);
          height: 84px;
          margin: auto;
          display: flex;
          align-items: center;
          justify-content: space-between;
        }

        .ah-brand {
          display: inline-flex;
          align-items: center;
          gap: 11px;
          font-size: 27px;
          font-weight: 600;
          letter-spacing: -1.5px;
        }

        .ah-logo {
          width: 37px;
          height: 37px;
          display: grid;
          place-items: center;
          color: var(--mint);
        }

        .ah-logo svg {
          width: 34px;
          height: 34px;
        }

        .ah-navlinks {
          display: flex;
          align-items: center;
          gap: 38px;
          position: absolute;
          left: 50%;
          transform: translateX(-50%);
        }

        .ah-navlinks a,
        .ah-signin {
          color: #b8c3c5 !important;
          font-size: 14px;
          font-weight: 500;
          transition: color .25s;
        }

        .ah-navlinks a:hover,
        .ah-signin:hover {
          color: var(--mint) !important;
        }

        .ah-nav-actions {
          display: flex;
          align-items: center;
          gap: 26px;
        }

        .ah-primary,
        .ah-secondary {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 12px;
          padding: 0 25px;
          height: 54px;
          border-radius: 11px;
          font-size: 15px;
          font-weight: 600;
          letter-spacing: -.35px;
          transition: all .3s ease;
          white-space: nowrap;
        }

        .ah-primary {
          color: #06251b !important;
          background: linear-gradient(115deg,#a0ffdf,#5ce8b9);
          border: 1px solid #a4ffdf;
          box-shadow:
            inset 0 1px 0 rgba(255,255,255,.35),
            0 6px 35px rgba(72,239,176,.14);
        }

        .ah-primary:hover {
          transform: translateY(-3px);
          box-shadow: 0 8px 38px rgba(72,239,176,.32);
        }

        .ah-primary svg {
          transition: transform .3s;
        }

        .ah-primary:hover svg {
          transform: translateX(4px);
        }

        .ah-secondary {
          background: rgba(255,255,255,.045);
          border: 1px solid rgba(255,255,255,.16);
          backdrop-filter: blur(18px);
        }

        .ah-secondary:hover {
          background: rgba(255,255,255,.09);
          border-color: rgba(255,255,255,.3);
          transform: translateY(-3px);
        }

        .ah-small {
          height: 41px;
          border-radius: 9px;
          padding: 0 18px;
          font-size: 14px;
        }

        .ah-mobile-toggle {
          display: none;
          border: 0;
          background: none;
          padding: 6px;
          font-size: 24px !important;
        }

        .ah-hero {
          position: relative;
          text-align: center;
          padding: 76px 20px 78px;
          z-index: 1;
        }

        .ah-hero::before {
          content: "";
          position: absolute;
          inset: -100px -10% -350px;
          background:
            radial-gradient(
              ellipse at 50% 0%,
              rgba(22,97,80,.16),
              transparent 52%
            ),
            radial-gradient(
              ellipse at 10% 65%,
              rgba(12,141,117,.16),
              transparent 40%
            ),
            radial-gradient(
              ellipse at 90% 65%,
              rgba(20,181,134,.15),
              transparent 40%
            );
          pointer-events: none;
          z-index: -3;
        }

        .ah-grid {
          position: absolute;
          inset: -100px 0 -400px;
          background-image:
            linear-gradient(rgba(140,246,211,.035) 1px, transparent 1px),
            linear-gradient(90deg,rgba(140,246,211,.035) 1px, transparent 1px);
          background-size: 65px 65px;
          mask-image: radial-gradient(
            ellipse at center,
            #000 5%,
            transparent 78%
          );
          z-index: -2;
          pointer-events: none;
        }

        .ah-waves {
          position: absolute;
          width: 100%;
          height: 760px;
          top: -20px;
          left: 0;
          pointer-events: none;
          z-index: -1;
          overflow: visible;
        }

        .ah-wave-group {
          animation: ahWave 12s ease-in-out infinite alternate;
          transform-origin: center;
        }

        @keyframes ahWave {
          from { transform: translateY(-8px) scaleY(.97); }
          to { transform: translateY(12px) scaleY(1.04); }
        }

        .ah-badge {
          display: inline-flex;
          align-items: center;
          gap: 9px;
          padding: 8px 15px;
          border-radius: 99px;
          border: 1px solid rgba(126,255,210,.22);
          background: rgba(52,143,111,.09);
          color: #a4f6d9;
          font-size: 12px;
          font-weight: 500;
          letter-spacing: .15px;
          backdrop-filter: blur(10px);
          animation: ahRise .6s ease both;
        }

        .ah-badge-dot {
          width: 7px;
          height: 7px;
          background: var(--green);
          border-radius: 50%;
          box-shadow: 0 0 14px var(--green);
          animation: ahPulse 2.4s ease-in-out infinite;
        }

        @keyframes ahPulse {
          50% {
            opacity: .5;
            box-shadow: 0 0 23px var(--green);
          }
        }

        .ah-hero h1 {
          max-width: 1100px;
          margin: 27px auto 25px;
          font-size: clamp(54px,6.3vw,100px);
          font-weight: 500;
          line-height: 1.045;
          letter-spacing: -.067em;
          color: #f5faf8;
          animation: ahRise .7s .1s ease both;
        }

        .ah-hero h1 em,
        .ah-heading em,
        .ah-final h2 em {
          font-family: 'Instrument Serif', Georgia, serif;
          font-style: italic;
          font-weight: 400;
          letter-spacing: -.028em;
          font-size: 1.16em;
          line-height: .85;
          background: linear-gradient(
            105deg,
            #c4ffeb,
            #7fffd4 45%,
            #43d9a7
          );
          background-clip: text;
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
          padding-right: .08em;
        }

        .ah-hero-description {
          max-width: 625px;
          margin: auto !important;
          font-size: clamp(16px,1.35vw,20px);
          line-height: 1.75;
          color: #a6b5b5 !important;
          letter-spacing: -.35px;
          text-wrap: balance;
          animation: ahRise .7s .2s ease both;
        }

        .ah-hero-actions {
          display: flex;
          justify-content: center;
          align-items: center;
          gap: 14px;
          margin-top: 34px;
          animation: ahRise .7s .3s ease both;
        }

        .ah-play {
          display: grid;
          place-items: center;
          width: 19px;
          height: 19px;
          border: 1.5px solid #cae1d9;
          border-radius: 50%;
          font-size: 9px;
          padding-left: 1px;
        }

        @keyframes ahRise {
          from {
            opacity: 0;
            transform: translateY(22px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        /* WORKSPACE PREVIEW */

        .ah-preview {
          position: relative;
          z-index: 3;
          width: min(1160px,89%);
          margin: auto;
          padding: 8px;
          border-radius: 25px;
          background: linear-gradient(
            160deg,
            rgba(144,255,220,.19),
            rgba(255,255,255,.035),
            rgba(79,239,184,.07)
          );
          border: 1px solid rgba(153,255,219,.22);
          box-shadow:
            0 -25px 110px rgba(44,220,163,.075),
            0 50px 100px rgba(0,0,0,.5);
          animation: ahRise .8s .4s ease both;
        }

        .ah-preview::before {
          content: "";
          width: 35%;
          height: 1px;
          position: absolute;
          left: 32.5%;
          top: -1px;
          background: linear-gradient(
            90deg,
            transparent,
            #96ffdf,
            transparent
          );
          box-shadow: 0 0 25px #63eac2;
        }

        .ah-window {
          background: #0c1214;
          border: 1px solid #263235;
          border-radius: 18px;
          overflow: hidden;
        }

        .ah-window-top {
          height: 65px;
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 0 25px;
          border-bottom: 1px solid var(--border);
          background: linear-gradient(100deg,#141e20,#101719);
        }

        .ah-window-title {
          display: flex;
          align-items: center;
          gap: 16px;
          font-size: 13px;
          color: #94a6a8;
        }

        .ah-window-title strong {
          font-size: 15px;
          color: white;
          font-weight: 550;
        }

        .ah-window-title svg {
          color: var(--mint);
        }

        .ah-window-status {
          display: flex;
          align-items: center;
          gap: 8px;
          color: #a0b4b0;
          font-size: 12px;
        }

        .ah-window-body {
          display: grid;
          grid-template-columns: 205px 1fr;
          min-height: 405px;
        }

        .ah-sidebar {
          padding: 27px 14px;
          border-right: 1px solid var(--border);
          background: #0e1618;
        }

        .ah-sidebar-label {
          font-size: 10px;
          letter-spacing: 1.8px;
          color: #839396;
          margin: 0 12px 18px;
        }

        .ah-sidebar-item {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 13px 14px;
          margin-bottom: 5px;
          color: #9daeb1;
          font-size: 13px;
          border-radius: 8px;
          font-weight: 500;
        }

        .ah-sidebar-item.active {
          background: rgba(80,235,174,.11);
          color: var(--mint);
          border: 1px solid rgba(80,235,174,.14);
        }

        .ah-graph-area {
          position: relative;
          padding: 34px 30px;
          background-color: #0a1113;
          background-image: radial-gradient(
            rgba(170,225,208,.14) .8px,
            transparent .8px
          );
          background-size: 19px 19px;
        }

        .ah-graph-labels {
          display: grid;
          grid-template-columns: 1fr 1.15fr 1fr;
          gap: 65px;
          margin-bottom: 26px;
          color: #83989a;
          font-size: 10px;
          letter-spacing: 1.4px;
          text-transform: uppercase;
        }

        .ah-graph {
          display: grid;
          grid-template-columns: 1fr 1.15fr 1fr;
          gap: 65px;
          align-items: center;
          position: relative;
        }

        .ah-graph-col {
          display: flex;
          flex-direction: column;
          gap: 25px;
          min-width: 0;
          position: relative;
          z-index: 2;
        }

        .ah-node {
          display: flex;
          align-items: center;
          gap: 12px;
          width: 100%;
          min-width: 0;
          min-height: 69px;
          padding: 13px;
          border-radius: 11px;
          border: 1px solid #304143;
          background: linear-gradient(120deg,#172225,#10191b);
          text-align: left;
          transition: all .28s ease;
          position: relative;
        }

        .ah-node-content {
          min-width: 0;
        }

        .ah-node b,
        .ah-node small {
          display: block;
          overflow: hidden;
          white-space: nowrap;
          text-overflow: ellipsis;
        }

        .ah-node b {
          font-size: 12px;
          color: #e7f1ee;
          font-weight: 550;
        }

        .ah-node small {
          color: #889b9d;
          font-size: 11px;
          margin-top: 5px;
          font-family: monospace;
        }

        .ah-node-icon {
          width: 33px;
          height: 33px;
          border-radius: 8px;
          background: rgba(79,226,170,.12);
          color: var(--mint);
          display: grid;
          place-items: center;
          flex-shrink: 0;
        }

        .ah-node.document {
          border-color: #52416c;
        }

        .ah-node.document .ah-node-icon {
          color: #c0a4ff;
          background: #322744;
        }

        .ah-node.code {
          border-color: #314b68;
        }

        .ah-node.code .ah-node-icon {
          background: #1c324b;
          color: #83bdff;
        }

        .ah-node.selected {
          background: linear-gradient(120deg,#15372d,#10231f);
          border-color: #53d9ae;
          box-shadow:
            0 0 0 3px rgba(74,228,169,.065),
            0 0 26px rgba(63,227,165,.12);
          transform: translateY(-2px);
        }

        .ah-node.requirement::before,
        .ah-node.requirement::after {
          content: "";
          position: absolute;
          top: 50%;
          width: 66px;
          border-top: 1px dashed #46635c;
        }

        .ah-node.requirement::before {
          right: 100%;
        }

        .ah-node.requirement::after {
          left: 100%;
        }

        .ah-node.requirement.selected::before,
        .ah-node.requirement.selected::after {
          border-color: var(--mint);
        }

        .ah-node.requirement:first-child::before {
          height: 96px;
          border-left: 1px dashed #46635c;
          border-radius: 16px 0 0 0;
        }

        .ah-node.requirement:last-child::before {
          top: auto;
          bottom: 50%;
          height: 96px;
          border-top: 0;
          border-bottom: 1px dashed #46635c;
          border-left: 1px dashed #46635c;
          border-radius: 0 0 0 16px;
        }

        .ah-graph-bottom {
          margin-top: 30px;
          display: flex;
          justify-content: space-between;
          gap: 15px;
          font-size: 11px;
          color: #819497;
          line-height: 1.6;
        }

        .ah-graph-bottom strong {
          color: var(--mint);
          font-weight: 500;
        }

        /* TECHNOLOGY STRIP */

        .ah-tech {
          width: min(1000px,90%);
          margin: 85px auto 0;
          text-align: center;
        }

        .ah-tech p {
          color: #829291;
          font-size: 12px;
          letter-spacing: 2.5px;
          text-transform: uppercase;
        }

        .ah-tech-list {
          margin-top: 30px;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: center;
          gap: 40px 65px;
        }

        .ah-tech-list span {
          display: flex;
          gap: 10px;
          align-items: center;
          font-size: 20px;
          color: #a5b4b3;
          font-weight: 600;
          letter-spacing: -.8px;
          transition: color .3s;
        }

        .ah-tech-list span:hover {
          color: var(--mint);
        }

        /* FEATURES */

        .ah-features {
          padding: 155px 0 125px;
        }

        .ah-section-intro {
          text-align: center;
          max-width: 800px;
          margin: 0 auto 62px;
        }

        .ah-eyebrow {
          display: inline-flex;
          align-items: center;
          gap: 12px;
          color: var(--green);
          font-family: monospace;
          font-size: 12px;
          font-weight: 500;
          letter-spacing: 2px;
          text-transform: uppercase;
          margin-bottom: 20px;
        }

        .ah-eyebrow::before {
          content: "";
          width: 25px;
          height: 1px;
          background: var(--green);
        }

        .ah-heading {
          font-size: clamp(40px,4.7vw,68px);
          letter-spacing: -.058em;
          font-weight: 500;
          line-height: 1.12;
          color: #f5faf8;
        }

        .ah-description {
          color: var(--muted) !important;
          font-size: 16px;
          line-height: 1.85;
          margin-top: 20px !important;
          max-width: 580px;
          margin-inline: auto !important;
        }

        .ah-cards {
          display: grid;
          grid-template-columns: repeat(3,1fr);
          gap: 19px;
        }

        .ah-card {
          position: relative;
          padding: 32px;
          min-height: 285px;
          overflow: hidden;
          border-radius: 20px;
          border: 1px solid var(--border);
          background: linear-gradient(
            140deg,
            rgba(21,34,34,.8),
            rgba(12,19,21,.7)
          );
          transition: transform .35s,border-color .35s;
        }

        .ah-card::before {
          position: absolute;
          content: "";
          inset: 0;
          background: radial-gradient(
            circle at 5% 0%,
            rgba(72,228,166,.12),
            transparent 65%
          );
          opacity: 0;
          transition: opacity .35s;
          pointer-events: none;
        }

        .ah-card:hover {
          transform: translateY(-6px);
          border-color: rgba(109,255,202,.3);
        }

        .ah-card:hover::before {
          opacity: 1;
        }

        .ah-card-top {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 33px;
        }

        .ah-card-icon {
          width: 49px;
          height: 49px;
          display: grid;
          place-items: center;
          border-radius: 14px;
          color: var(--mint);
          border: 1px solid rgba(109,255,202,.17);
          background: rgba(71,220,164,.08);
          transition: transform .35s;
        }

        .ah-card:hover .ah-card-icon {
          transform: rotate(-7deg) scale(1.08);
        }

        .ah-tag {
          font-size: 10px;
          font-family: monospace;
          letter-spacing: 1.5px;
          color: #829694;
        }

        .ah-card h3 {
          font-size: 21px;
          font-weight: 550;
          line-height: 1.3;
          letter-spacing: -.8px;
          margin-bottom: 13px;
        }

        .ah-card p {
          font-size: 14px;
          line-height: 1.85;
          color: #99a9a9;
        }

        /* WORKFLOW */

        .ah-workflow {
          display: grid;
          grid-template-columns: .95fr 1fr;
          gap: 90px;
          align-items: center;
          padding: 105px 0 130px;
          border-top: 1px solid var(--border);
        }

        .ah-workflow-copy .ah-description {
          margin-inline: 0 !important;
          max-width: 450px;
          margin-bottom: 32px !important;
        }

        .ah-steps {
          display: flex;
          flex-direction: column;
          gap: 13px;
        }

        .ah-step {
          display: grid;
          grid-template-columns: 40px 1fr 20px;
          gap: 17px;
          align-items: start;
          border-radius: 15px;
          border: 1px solid var(--border);
          background: #0c1315;
          padding: 24px;
          text-align: left;
          transition: all .35s;
          width: 100%;
        }

        .ah-step.active {
          border-color: rgba(94,240,180,.34);
          background: linear-gradient(
            120deg,
            rgba(36,112,85,.22),
            rgba(16,28,28,.7)
          );
        }

        .ah-step:hover {
          border-color: rgba(94,240,180,.26);
        }

        .ah-step-number {
          color: #7c9290;
          font-family: monospace;
          font-size: 14px;
          padding-top: 3px;
        }

        .ah-step.active .ah-step-number {
          color: var(--mint);
        }

        .ah-step strong {
          display: block;
          color: #e7f0ed;
          font-size: 17px;
          line-height: 1.4;
          font-weight: 500;
          letter-spacing: -.5px;
        }

        .ah-step-description {
          display: block;
          color: #a1b4b0;
          font-size: 14px;
          line-height: 1.8;
          margin-top: 12px;
          animation: ahRise .35s ease both;
        }

        .ah-step-arrow {
          font-size: 20px;
          color: #879d98;
          line-height: 1;
          transition: transform .3s;
        }

        .ah-step.active .ah-step-arrow {
          color: var(--mint);
          transform: rotate(45deg);
        }

        /* FINAL CTA */

        .ah-final {
          position: relative;
          text-align: center;
          padding: 105px 25px;
          border: 1px solid rgba(132,255,206,.16);
          border-radius: 28px;
          overflow: hidden;
          background:
            radial-gradient(
              ellipse at 50% 120%,
              rgba(36,210,148,.23),
              transparent 65%
            ),
            linear-gradient(150deg,#101e1d,#0a1113);
        }

        .ah-final::before {
          content: "";
          position: absolute;
          inset: 0;
          background-image:
            linear-gradient(rgba(135,255,215,.045) 1px,transparent 1px),
            linear-gradient(90deg,rgba(135,255,215,.045) 1px,transparent 1px);
          background-size: 45px 45px;
          mask-image: linear-gradient(to top,#000,transparent);
          pointer-events: none;
        }

        .ah-final > * {
          position: relative;
        }

        .ah-final h2 {
          font-size: clamp(42px,5vw,75px);
          font-weight: 500;
          line-height: 1.1;
          letter-spacing: -.06em;
          margin-bottom: 19px;
        }

        .ah-final p {
          color: #a1b5b1;
          font-size: 16px;
          line-height: 1.7;
          margin-bottom: 32px;
        }

        .ah-footer {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 25px;
          margin-top: 100px;
          padding: 38px 0;
          border-top: 1px solid var(--border);
        }

        .ah-footer .ah-brand {
          font-size: 22px;
        }

        .ah-footer-links {
          display: flex;
          flex-wrap: wrap;
          gap: 26px;
          font-size: 13px;
          color: #9aabaa;
        }

        .ah-footer-links a:hover {
          color: var(--mint);
        }

        .ah-footer small {
          color: #829391;
          font-size: 12px;
        }

        /* RESPONSIVE */

        @media (max-width: 1050px) {
          .ah-window-body {
            grid-template-columns: 165px 1fr;
          }

          .ah-graph,
          .ah-graph-labels {
            gap: 30px;
          }

          .ah-node.requirement::before,
          .ah-node.requirement::after {
            width: 31px;
          }

          .ah-node {
            gap: 8px;
            padding: 10px;
          }

          .ah-node-icon {
            width: 28px;
            height: 28px;
          }

          .ah-workflow {
            gap: 45px;
          }

          .ah-card {
            padding: 25px;
          }
        }

        @media (max-width: 850px) {
          .ah-navlinks {
            display: none;
          }

          .ah-navlinks.open {
            display: flex;
            position: absolute;
            top: 73px;
            left: 0;
            right: 0;
            transform: none;
            background: #10191b;
            border: 1px solid var(--border);
            border-radius: 15px;
            padding: 24px;
            flex-direction: column;
            align-items: flex-start;
            gap: 24px;
            box-shadow: 0 25px 50px #0008;
          }

          .ah-mobile-toggle {
            display: block;
          }

          .ah-sidebar {
            display: none;
          }

          .ah-window-body {
            display: block;
            min-height: auto;
          }

          .ah-cards {
            grid-template-columns: repeat(2,1fr);
          }

          .ah-workflow {
            grid-template-columns: 1fr;
            gap: 45px;
            padding: 80px 0;
          }

          .ah-features {
            padding: 110px 0 90px;
          }

          .ah-footer {
            flex-wrap: wrap;
          }
        }

        @media (max-width: 600px) {
          .ah-navbar {
            height: 72px;
          }

          .ah-brand {
            font-size: 23px;
            gap: 6px;
          }

          .ah-logo {
            width: 30px;
          }

          .ah-logo svg {
            width: 28px;
          }

          .ah-nav-actions {
            gap: 12px;
          }

          .ah-signin {
            display: none;
          }

          .ah-small {
            font-size: 12px;
            padding: 0 13px;
            height: 37px;
            gap: 7px;
          }

          .ah-hero {
            padding: 67px 17px 65px;
          }

          .ah-hero h1 {
            font-size: clamp(44px,10.5vw,60px);
            line-height: 1.08;
            margin-top: 26px;
            margin-bottom: 22px;
          }

          .ah-hero h1 br {
            display: none;
          }

          .ah-hero-description {
            font-size: 15px;
            line-height: 1.75;
          }

          .ah-hero-actions {
            gap: 10px;
            margin-top: 27px;
            flex-wrap: wrap;
          }

          .ah-hero-actions a {
            height: 48px;
            font-size: 13px;
            padding: 0 15px;
            gap: 8px;
          }

          .ah-waves {
            width: 160%;
            left: -30%;
            top: 65px;
            opacity: .7;
          }

          .ah-preview {
            width: 93%;
            padding: 5px;
            border-radius: 18px;
          }

          .ah-window {
            border-radius: 13px;
          }

          .ah-window-top {
            padding: 0 16px;
            height: 54px;
          }

          .ah-window-title {
            gap: 9px;
          }

          .ah-window-title strong {
            font-size: 13px;
          }

          .ah-window-title span {
            display: none;
          }

          .ah-window-status {
            font-size: 10px;
          }

          .ah-graph-area {
            padding: 22px 14px;
          }

          .ah-graph {
            grid-template-columns: 1fr;
            gap: 13px;
          }

          .ah-graph-col {
            gap: 10px;
          }

          .ah-graph-labels {
            display: none;
          }

          .ah-node {
            min-height: 58px;
          }

          .ah-node-content {
            display: flex;
            flex-direction: column;
          }

          .ah-node.requirement::before,
          .ah-node.requirement::after {
            display: none;
          }

          .ah-graph-col:last-child .ah-node:not(.selected-code) {
            display: none;
          }

          .ah-graph-bottom {
            flex-direction: column;
            gap: 5px;
            margin-top: 17px;
          }

          .ah-tech {
            margin-top: 65px;
          }

          .ah-tech-list {
            gap: 25px 32px;
          }

          .ah-tech-list span {
            font-size: 16px;
          }

          .ah-tech p {
            font-size: 10px;
            letter-spacing: 1.5px;
          }

          .ah-cards {
            grid-template-columns: 1fr;
          }

          .ah-card {
            min-height: 240px;
          }

          .ah-section-intro {
            margin-bottom: 38px;
          }

          .ah-features {
            padding: 100px 0 75px;
          }

          .ah-heading {
            font-size: 42px;
          }

          .ah-description {
            font-size: 15px;
          }

          .ah-step {
            grid-template-columns: 25px 1fr 18px;
            padding: 20px 16px;
            gap: 12px;
          }

          .ah-step strong {
            font-size: 15px;
          }

          .ah-final {
            padding: 70px 20px;
          }

          .ah-final h2 {
            font-size: 44px;
          }

          .ah-footer {
            margin-top: 65px;
            flex-direction: column;
            text-align: center;
            padding-bottom: 35px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .aether-home *,
          .aether-home *::before,
          .aether-home *::after {
            animation: none !important;
            transition: none !important;
          }
        }
      `}</style>

      {/* NAVIGATION */}

      <header className="ah-navbar">
        <Link href="/" className="ah-brand">
          <span className="ah-logo">
            <svg viewBox="0 0 40 38" fill="currentColor">
              <path d="M1 34 17 4Q18 2 20 2H24L27.4 8.6 13.5 34Z" />
              <path
                opacity=".65"
                d="M18 34 24 23H34L39.6 34Z"
              />
              <path d="M25.9 19.6 29.2 13.4 32.5 19.6Z" />
            </svg>
          </span>
          Aether
        </Link>

        <nav
          className={`ah-navlinks ${menuOpen ? "open" : ""}`}
          id="main-menu"
          aria-label="Main navigation"
        >
          <a href="#preview" onClick={() => setMenuOpen(false)}>
            Product
          </a>
          <a href="#features" onClick={() => setMenuOpen(false)}>
            Features
          </a>
          <a href="#workflow" onClick={() => setMenuOpen(false)}>
            Workflow
          </a>
          <a href="#integrations" onClick={() => setMenuOpen(false)}>
            Integrations
          </a>
        </nav>

        <div className="ah-nav-actions">
          <Link href="/login" className="ah-signin">
            Sign in
          </Link>

          <Link href="/register" className="ah-primary ah-small">
            Get started
            <Icon name="arrow" size={15} />
          </Link>

          <button
            className="ah-mobile-toggle"
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label="Toggle navigation"
            aria-expanded={menuOpen}
            aria-controls="main-menu"
          >
            {menuOpen ? "✕" : "☰"}
          </button>
        </div>
      </header>

      {/* HERO */}

      <section className="ah-hero">
        <div className="ah-grid" />

        <svg
          className="ah-waves"
          viewBox="0 0 1600 760"
          preserveAspectRatio="none"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="aetherWave">
              <stop offset="0%" stopColor="#59f6cd" stopOpacity=".8" />
              <stop offset="35%" stopColor="#34c99f" stopOpacity=".2" />
              <stop offset="50%" stopColor="#34c99f" stopOpacity=".06" />
              <stop offset="70%" stopColor="#34c99f" stopOpacity=".23" />
              <stop offset="100%" stopColor="#59f6cd" stopOpacity=".8" />
            </linearGradient>

            <filter id="aetherGlow">
              <feGaussianBlur stdDeviation="28" />
            </filter>
          </defs>

          <path
            d="M-100 230 C300 520 460 510 800 620 C1190 520 1400 490 1700 190"
            stroke="#22dda4"
            strokeWidth="75"
            opacity=".1"
            filter="url(#aetherGlow)"
          />

          <g className="ah-wave-group">
            {Array.from({ length: 65 }, (_, i) => (
              <path
                key={i}
                d={`
                  M -100 ${190 + i * 4}
                  C ${210 + i} ${370 + i * 5}
                    ${400 - i} ${560 - i * 2}
                    800 ${570 + i * 1.7}
                  C ${1130 + i} ${540 - i}
                    ${1400 - i} ${370 + i * 3}
                    1700 ${150 + i * 5}
                `}
                stroke="url(#aetherWave)"
                strokeWidth={i % 8 === 0 ? ".9" : ".45"}
                opacity={i % 8 === 0 ? ".5" : ".22"}
              />
            ))}

            {Array.from({ length: 42 }, (_, i) => (
              <path
                key={`secondary-${i}`}
                d={`
                  M -100 ${460 + i * 3}
                  C 250 ${180 + i * 4}
                    400 ${680 - i * 3}
                    800 ${640 - i}
                  C 1200 ${650 - i * 2}
                    1340 ${190 + i * 4}
                    1700 ${430 + i * 3}
                `}
                stroke="url(#aetherWave)"
                strokeWidth=".55"
                strokeDasharray="1 4"
                opacity=".32"
              />
            ))}
          </g>

          {Array.from({ length: 100 }, (_, i) => (
            <circle
              key={`star-${i}`}
              cx={(i * 137.54) % 1600}
              cy={(i * 83.37) % 740}
              r={i % 5 === 0 ? 1.1 : 0.6}
              fill="#8bffdb"
              opacity={((i % 7) + 1) * 0.055}
            />
          ))}
        </svg>

        <div className="ah-badge">
          <span className="ah-badge-dot" />
          AI-powered software intelligence
        </div>

        <h1>
          Keep your code aligned <br />
          with <em>project intent.</em>
        </h1>

        <p className="ah-hero-description">
          Turn specifications into clear requirements, connect them to your
          codebase, and follow every change from GitHub to VS Code.
        </p>

        <div className="ah-hero-actions">
          <Link href="/register" className="ah-primary">
            Create a project
            <Icon name="arrow" size={18} />
          </Link>

          <a href="#preview" className="ah-secondary">
            <span className="ah-play">▶</span>
            Explore demo
          </a>
        </div>
      </section>

      {/* INTERACTIVE WORKSPACE PREVIEW */}

      <section className="ah-preview" id="preview">
        <div className="ah-window">
          <div className="ah-window-top">
            <div className="ah-window-title">
              <Icon name="spark" size={21} />
              <strong>ShopWise</strong>
              <span>/</span>
              <span>Workspace</span>
              <span>/</span>
              <span>Intent Graph</span>
            </div>

            <div className="ah-window-status">
              <span className="ah-badge-dot" />
              Interactive demo
            </div>
          </div>

          <div className="ah-window-body">
            <aside className="ah-sidebar">
              <div className="ah-sidebar-label">WORKSPACE</div>

              {[
                ["file", "Documents"],
                ["listCheck", "Requirements"],
                ["graph", "Intent Graph"],
                ["code", "Codebase"],
                ["spark", "Live Activity"],
              ].map(([icon, label]) => (
                <div
                  key={label}
                  className={`ah-sidebar-item ${
                    label === "Intent Graph" ? "active" : ""
                  }`}
                >
                  <Icon name={icon} size={17} />
                  {label}
                </div>
              ))}
            </aside>

            <div className="ah-graph-area">
              <div className="ah-graph-labels">
                <span>Source document</span>
                <span>Requirements</span>
                <span>Linked code</span>
              </div>

              <div className="ah-graph">
                <div className="ah-graph-col">
                  <div className="ah-node document">
                    <span className="ah-node-icon">
                      <Icon name="doc" size={18} />
                    </span>

                    <div className="ah-node-content">
                      <b>ShopWise SRS</b>
                      <small>PDF · Version 2.1</small>
                    </div>
                  </div>
                </div>

                <div className="ah-graph-col">
                  {requirements.map((item, index) => (
                    <button
                      key={item.id}
                      className={`ah-node requirement ${
                        selected === index ? "selected" : ""
                      }`}
                      onClick={() => setSelected(index)}
                      aria-pressed={selected === index}
                    >
                      <span className="ah-node-icon">
                        <Icon name="check" size={17} />
                      </span>

                      <span className="ah-node-content">
                        <b>{item.title}</b>
                        <small>{item.id}</small>
                      </span>
                    </button>
                  ))}
                </div>

                <div className="ah-graph-col">
                  {requirements.map((item, index) => (
                    <button
                      key={item.file}
                      className={`ah-node code ${
                        selected === index
                          ? "selected selected-code"
                          : ""
                      }`}
                      onClick={() => setSelected(index)}
                      aria-pressed={selected === index}
                    >
                      <span className="ah-node-icon">
                        <Icon name="code" size={18} />
                      </span>

                      <span className="ah-node-content">
                        <b>{item.file}</b>
                        <small>{item.symbol}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="ah-graph-bottom">
                <span aria-live="polite">
                  <strong>{requirements[selected].id}</strong>
                  {" → "}
                  {requirements[selected].file}
                </span>

                <span>Select a requirement to explore its code link.</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* INTEGRATIONS */}

      <section className="ah-tech" id="integrations">
        <p>Built around your development workflow</p>

        <div className="ah-tech-list">
          <span>
            <Icon name="code" size={25} />
            GitHub
          </span>

          <span>
            <Icon name="code" size={25} />
            VS Code
          </span>

          <span>
            <Icon name="graph" size={25} />
            Neo4j
          </span>

          <span>
            <Icon name="spark" size={25} />
            Gemini
          </span>
        </div>
      </section>

      {/* FEATURES */}

      <section className="ah-container ah-features" id="features">
        <div className="ah-section-intro">
          <div className="ah-eyebrow">Platform capabilities</div>

          <h2 className="ah-heading">
            One workspace.
            <br />
            <em>Complete project clarity.</em>
          </h2>

          <p className="ah-description">
            Understand what needs to be built, where it belongs in your
            codebase, and how implementation evolves over time.
          </p>
        </div>

        <div className="ah-cards">
          {features.map((feature) => (
            <article className="ah-card" key={feature.title}>
              <div className="ah-card-top">
                <span className="ah-card-icon">
                  <Icon name={feature.icon} size={24} />
                </span>

                <span className="ah-tag">{feature.tag}</span>
              </div>

              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
            </article>
          ))}
        </div>
      </section>

      {/* WORKFLOW */}

      <section className="ah-container ah-workflow" id="workflow">
        <div className="ah-workflow-copy">
          <div className="ah-eyebrow">How it works</div>

          <h2 className="ah-heading">
            From specification
            <br />
            to <em>source code.</em>
          </h2>

          <p className="ah-description">
            Follow each requirement from its original document to the
            files and functions that bring it to life.
          </p>

          <Link href="/register" className="ah-primary">
            Start your workspace
            <Icon name="arrow" size={17} />
          </Link>
        </div>

        <div className="ah-steps">
          {workflow.map((step, index) => (
            <button
              key={step.title}
              className={`ah-step ${
                activeStep === index ? "active" : ""
              }`}
              onClick={() =>
                setActiveStep(activeStep === index ? -1 : index)
              }
              aria-expanded={activeStep === index}
            >
              <span className="ah-step-number">
                {String(index + 1).padStart(2, "0")}
              </span>

              <span>
                <strong>{step.title}</strong>

                {activeStep === index && (
                  <span className="ah-step-description">
                    {step.description}
                  </span>
                )}
              </span>

              <span className="ah-step-arrow">+</span>
            </button>
          ))}
        </div>
      </section>

      {/* FINAL CTA */}

      <section className="ah-container ah-final">
        <h2>
          Build with <em>intent.</em>
        </h2>

        <p>
          Bring your requirements, architecture and development activity
          together.
        </p>

        <Link href="/register" className="ah-primary">
          Get started with Aether
          <Icon name="arrow" size={18} />
        </Link>
      </section>

      {/* FOOTER */}

      <footer className="ah-container ah-footer">
        <Link href="/" className="ah-brand">
          <span className="ah-logo">
            <svg viewBox="0 0 40 38" fill="currentColor">
              <path d="M1 34 17 4Q18 2 20 2H24L27.4 8.6 13.5 34Z" />
              <path opacity=".65" d="M18 34 24 23H34L39.6 34Z" />
              <path d="M25.9 19.6 29.2 13.4 32.5 19.6Z" />
            </svg>
          </span>
          Aether
        </Link>

        <div className="ah-footer-links">
          <a href="#features">Features</a>
          <a href="#workflow">Workflow</a>
          <Link href="/login">Sign in</Link>
          <Link href="/register">Register</Link>
        </div>

        <small>
          © {new Date().getFullYear()} Aether. All rights reserved.
        </small>
      </footer>
    </main>
  );
}