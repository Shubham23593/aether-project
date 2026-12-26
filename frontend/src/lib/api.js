const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api";
const inflightGets = new Map();

export function saveToken(token) {
  window.localStorage.setItem("aether_token", token);
}

export function clearToken() {
  window.localStorage.removeItem("aether_token");
  inflightGets.clear();
}

export function getToken() {
  return window.localStorage.getItem("aether_token");
}

export async function apiRequest(path, options = {}) {
  const token = typeof window === "undefined" ? null : getToken();
  const method = (options.method || "GET").toUpperCase();
  const canDedupe = method === "GET" && !options.signal && typeof window !== "undefined";
  const dedupeKey = canDedupe ? `${token || ""}:${path}` : "";

  if (canDedupe && inflightGets.has(dedupeKey)) {
    return inflightGets.get(dedupeKey);
  }

  const headers = new Headers(options.headers || {});
  if (options.body && !(options.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) headers.set("Authorization", `Bearer ${token}`);

  const requestPromise = (async () => {
    const response = await fetch(`${API_URL}${path}`, { ...options, method, headers });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || "Request failed");
    return result;
  })();

  if (canDedupe) {
    inflightGets.set(dedupeKey, requestPromise);
    requestPromise.finally(() => {
      inflightGets.delete(dedupeKey);
    });
  }

  return requestPromise;
}
