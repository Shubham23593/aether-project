"use client";

import { useEffect } from "react";
import Icon from "./Icon";

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  busy = false,
  children,
  onConfirm,
  onCancel
}) {
  useEffect(() => {
    if (!open) return;
    function onKey(event) {
      if (event.key === "Escape" && !busy) onCancel?.();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="confirm-dialog-title" onClick={() => { if (!busy) onCancel?.(); }}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title-row">
            <span className={`modal-icon ${danger ? "modal-icon-danger" : ""}`}>
              <Icon name={danger ? "warning" : "info"} size={18} />
            </span>
            <h3 id="confirm-dialog-title">{title}</h3>
          </div>
          <button type="button" className="icon-btn" onClick={onCancel} disabled={busy} aria-label="Close dialog">
            <Icon name="close" size={16} />
          </button>
        </div>
        {description && <p className="modal-body-text">{description}</p>}
        {children}
        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
          <button type="button" className={`btn ${danger ? "btn-danger" : "btn-primary"}`} onClick={onConfirm} disabled={busy}>
            {busy ? "Please wait…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
