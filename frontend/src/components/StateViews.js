"use client";

import Icon from "./Icon";

export function LoadingSkeleton({ rows = 4, height = 56 }) {
  return (
    <div className="skeleton-stack" aria-busy="true" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="skeleton-bar" style={{ height }} />
      ))}
    </div>
  );
}

export function EmptyState({ icon = "folder", title, description, action }) {
  return (
    <div className="empty-state-box">
      <span className="empty-state-icon"><Icon name={icon} size={22} /></span>
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}

export function ErrorState({ title = "Could not load this view", message, onRetry }) {
  return (
    <div className="error-state-box" role="alert">
      <Icon name="warning" size={20} />
      <div>
        <strong>{title}</strong>
        <p>{message || "Please check your connection and try again."}</p>
      </div>
      {onRetry && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
          <Icon name="refresh" size={14} /> Retry
        </button>
      )}
    </div>
  );
}
