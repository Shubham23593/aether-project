"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Icon from "./Icon";

const ToastContext = createContext(null);

const toneIcon = {
  success: "check",
  error: "warning",
  warning: "warning",
  info: "info"
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const timers = useRef(new Map());
  const nextId = useRef(1);

  const dismiss = useCallback((id) => {
    const timer = timers.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      timers.current.delete(id);
    }
    setToasts((current) => current.filter((item) => item.id !== id));
  }, []);

  const push = useCallback((tone, title, description = "", options = {}) => {
    const id = nextId.current++;
    const duration = options.duration ?? (tone === "error" || tone === "warning" ? 7000 : 4500);
    setToasts((current) => {
      const entry = { id, tone, title, description };
      return [...current.slice(-3), entry];
    });
    if (duration > 0) {
      const timer = window.setTimeout(() => dismiss(id), duration);
      timers.current.set(id, timer);
    }
    return id;
  }, [dismiss]);

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      for (const timer of activeTimers.values()) window.clearTimeout(timer);
      activeTimers.clear();
    };
  }, []);

  const value = useMemo(() => ({
    push,
    dismiss,
    success: (title, description, options) => push("success", title, description, options),
    error: (title, description, options) => push("error", title, description, options),
    warning: (title, description, options) => push("warning", title, description, options),
    info: (title, description, options) => push("info", title, description, options)
  }), [push, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite" aria-atomic="false">
        {toasts.map((item) => (
          <div
            key={item.id}
            className={`toast toast-${item.tone}`}
            role={item.tone === "error" || item.tone === "warning" ? "alert" : "status"}
          >
            <span className="toast-icon"><Icon name={toneIcon[item.tone] || "info"} size={17} /></span>
            <div className="toast-copy">
              <strong>{item.title}</strong>
              {item.description && <p>{item.description}</p>}
            </div>
            <button type="button" className="toast-close" onClick={() => dismiss(item.id)} aria-label="Close notification">
              <Icon name="close" size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (ctx) return ctx;
  return {
    push: () => {},
    dismiss: () => {},
    success: () => {},
    error: () => {},
    warning: () => {},
    info: () => {}
  };
}
