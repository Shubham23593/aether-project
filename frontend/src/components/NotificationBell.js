"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Icon from "./Icon";

const toneIcon = {
  action: "warning",
  warning: "warning",
  error: "warning",
  success: "check",
  info: "info"
};

export default function NotificationBell({ notifications = [], storageKey = "global" }) {
  const [open, setOpen] = useState(false);
  const [readIds, setReadIds] = useState([]);
  const wrapRef = useRef(null);
  const key = `aether_notif_read:${storageKey}`;

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const stored = window.localStorage.getItem(key);
        setReadIds(stored ? JSON.parse(stored) : []);
      } catch {
        setReadIds([]);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [key]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event) {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    }
    function onKey(event) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function persist(ids) {
    setReadIds(ids);
    try { window.localStorage.setItem(key, JSON.stringify(ids.slice(-100))); } catch { /* ignore */ }
  }

  function markRead(id) {
    if (!readIds.includes(id)) persist([...readIds, id]);
  }

  function markAllRead() {
    persist([...new Set([...readIds, ...notifications.map((item) => item.id)])]);
  }

  const unreadCount = notifications.filter((item) => !readIds.includes(item.id)).length;

  return (
    <div className="notif-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`notif-bell ${unreadCount > 0 ? "has-unread" : ""}`}
        onClick={() => setOpen((current) => !current)}
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
        aria-expanded={open}
      >
        <Icon name="bell" size={17} />
        {unreadCount > 0 && <span className="notif-badge">{unreadCount > 9 ? "9+" : unreadCount}</span>}
      </button>

      {open && (
        <div className="notif-panel" role="region" aria-label="Notifications">
          <div className="notif-head">
            <div>
              <strong>Notifications</strong>
              <small>{unreadCount ? `${unreadCount} action${unreadCount === 1 ? "" : "s"} to check` : "All caught up"}</small>
            </div>
            {notifications.length > 0 && unreadCount > 0 && (
              <button type="button" className="text-link" onClick={markAllRead}>Mark all read</button>
            )}
          </div>

          <div className="notif-list">
            {notifications.length === 0 ? (
              <div className="notif-empty">
                <Icon name="check" size={20} />
                <p>No pending actions right now. Your project workflow is on track!</p>
              </div>
            ) : (
              notifications.map((item) => {
                const isUnread = !readIds.includes(item.id);
                const content = (
                  <>
                    <span className={`notif-dot notif-tone-${item.tone || "info"}`}>
                      <Icon name={toneIcon[item.tone] || "info"} size={14} />
                    </span>
                    <span className="notif-copy">
                      <strong>{item.title}</strong>
                      {item.body && <small>{item.body}</small>}
                      {item.actionLabel && <span className="notif-action-text">{item.actionLabel} →</span>}
                    </span>
                    {isUnread && <i className="notif-unread-dot" aria-hidden="true" />}
                  </>
                );

                if (item.href) {
                  return (
                    <Link
                      key={item.id}
                      href={item.href}
                      className={`notif-item ${isUnread ? "unread" : ""}`}
                      onClick={() => { markRead(item.id); setOpen(false); }}
                    >
                      {content}
                    </Link>
                  );
                }
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`notif-item ${isUnread ? "unread" : ""}`}
                    onClick={() => { markRead(item.id); setOpen(false); item.onAction?.(); }}
                  >
                    {content}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
