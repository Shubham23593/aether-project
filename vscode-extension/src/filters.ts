import * as path from "node:path";

const IGNORED_DIRS = new Set([
  "node_modules", "dist", "build", ".next", "out", "coverage", ".git", "vendor",
  ".venv", "venv", "__pycache__", "target", ".gradle", ".idea", "generated", "secrets", ".ssh"
]);

export function normalizeRelativePath(raw: string): string {
  const replaced = raw.trim().replace(/\\/g, "/").replace(/^\.?\//, "");
  if (!replaced || replaced.length > 500 || /[\x00-\x1f\x7f]/.test(replaced)) {
    return "";
  }
  const normalized = path.posix.normalize(replaced);
  if (!normalized || normalized === "." || normalized === ".." || normalized.startsWith("../") || path.posix.isAbsolute(normalized)) {
    return "";
  }
  return normalized;
}

export function isIgnoredPath(filePath: string, extraPatterns: string[] = []): boolean {
  const normalized = normalizeRelativePath(filePath);
  if (!normalized) return true;
  const lower = normalized.toLowerCase();
  const parts = lower.split("/");
  if (parts.some((part) => IGNORED_DIRS.has(part))) return true;
  if (parts.some((part) => /^(?:secrets?|credentials?|\.env.*)$/.test(part))) return true;
  if (extraPatterns.some((pattern) => {
    const cleaned = pattern.trim().toLowerCase();
    return cleaned.length > 0 && lower.includes(cleaned);
  })) return true;
  const name = parts[parts.length - 1] || "";
  if (name.startsWith(".")) return true;
  return /(?:secret|credential|password|private.?key|\.pem$|\.key$|\.p12$|\.lock$|\.min\.|\.generated\.|\.map$|package-lock|yarn\.lock|pnpm-lock|poetry\.lock|composer\.lock)/i.test(name);
}

export function redactSecretsInText(value: string): string {
  return value
    .replace(/mongodb(?:\+srv)?:\/\/[^@\s]+@/gi, "mongodb://[REDACTED]@")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|AQ\.[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_KEY]")
    .replace(/((?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1[REDACTED]");
}

export function parseGitRemoteRepo(remoteUrl: string): string | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;
  const httpsMatch = /^https?:\/\/(?:[^@/\s]+@)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (httpsMatch) return `${httpsMatch[1]}/${httpsMatch[2]}`;
  const sshMatch = /^(?:ssh:\/\/)?git@github\.com[:/]([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (sshMatch) return `${sshMatch[1]}/${sshMatch[2]}`;
  return null;
}

export function summarizeDiff(rawDiff: string): { addedLines: number; removedLines: number; hunks: string } {
  if (!rawDiff.trim()) {
    return { addedLines: 0, removedLines: 0, hunks: "" };
  }
  let addedLines = 0;
  let removedLines = 0;
  const keptLines: string[] = [];

  for (const line of rawDiff.split(/\r?\n/)) {
    if (line.startsWith("diff --git") || line.startsWith("index ")) continue;
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) addedLines++;
    else if (line.startsWith("-")) removedLines++;
    if (keptLines.length < 100) keptLines.push(line);
  }

  return {
    addedLines,
    removedLines,
    hunks: keptLines.join("\n").slice(0, 3800)
  };
}

export function extractChangedSymbols(diffText: string): string[] {
  const symbols = new Set<string>();
  const patterns = [
    /^\+\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /^\+\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function\b)/,
    /^\+\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /^\+\s*def\s+([A-Za-z_][\w]*)\s*\(/,
    /^\+\s*(?:public|private|protected)?\s*(?:static\s+)?(?:final\s+)?[\w<>\[\]]+\s+([A-Za-z_$][\w$]*)\s*\([^;]*\)\s*\{/,
    /^\+\s*(?:router|app)\.(get|post|put|patch|delete)\(\s*["']([^"']+)["']/i
  ];
  for (const line of diffText.split(/\r?\n/)) {
    if (!line.startsWith("+") || line.startsWith("+++")) continue;
    for (const pattern of patterns) {
      const match = pattern.exec(line);
      if (!match) continue;
      if (match[2]) symbols.add(`${match[1].toUpperCase()} ${match[2]}`);
      else if (match[1]) symbols.add(match[1]);
      if (symbols.size >= 20) return [...symbols];
      break;
    }
  }
  return [...symbols];
}
