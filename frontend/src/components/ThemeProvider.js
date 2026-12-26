"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";

const ThemeContext = createContext({ theme: "light", toggleTheme: () => {}, setTheme: () => {} });

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState("light");

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      try {
        const stored = window.localStorage.getItem("aether_theme");
        const preferred = stored === "dark" || stored === "light" ? stored : "light";
        setThemeState(preferred);
        document.documentElement.setAttribute("data-theme", preferred);
      } catch {
        document.documentElement.setAttribute("data-theme", "light");
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const setTheme = useCallback((next) => {
    const safe = next === "dark" ? "dark" : "light";
    setThemeState(safe);
    document.documentElement.setAttribute("data-theme", safe);
    try { window.localStorage.setItem("aether_theme", safe); } catch { /* ignore */ }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, setTheme, toggleTheme]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  return useContext(ThemeContext);
}
