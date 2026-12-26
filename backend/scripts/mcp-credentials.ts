import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type McpProfileMeta = {
  profileName: string;
  apiUrl: string;
  projectId: string;
  clientType: string;
  connectionId?: string | undefined;
};

function configBaseDir(): string {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "Aether");
  }
  if (process.platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Aether");
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config");
  return path.join(xdg, "aether");
}

function profilesFile(): string {
  return path.join(configBaseDir(), "mcp-profiles.json");
}

function dpapiFile(profileName: string): string {
  const safe = profileName.replace(/[^a-z0-9_-]/gi, "_").slice(0, 64);
  return path.join(configBaseDir(), "mcp-credentials", `${safe}.dpapi`);
}

export function validateTrustedApiUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid Aether API URL");
  }
  if (parsed.username || parsed.password) {
    throw new Error("API URL must not contain embedded credentials");
  }
  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
    throw new Error("Non-loopback Aether API URLs must use HTTPS");
  }
  return parsed.toString().replace(/\/$/, "");
}

export function readProfileMeta(profileName: string): McpProfileMeta | null {
  try {
    const file = profilesFile();
    if (!fs.existsSync(file)) return null;
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, McpProfileMeta>;
    return data[profileName] || null;
  } catch {
    return null;
  }
}

export function saveProfileMeta(meta: McpProfileMeta): void {
  const dir = configBaseDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = profilesFile();
  let data: Record<string, McpProfileMeta> = {};
  if (fs.existsSync(file)) {
    try {
      data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, McpProfileMeta>;
    } catch {
      data = {};
    }
  }
  // Never store tokens or secrets inside mcp-profiles.json.
  data[meta.profileName] = {
    profileName: meta.profileName,
    apiUrl: validateTrustedApiUrl(meta.apiUrl),
    projectId: meta.projectId,
    clientType: meta.clientType,
    ...(meta.connectionId ? { connectionId: meta.connectionId } : {})
  };
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { encoding: "utf8", mode: 0o600 });
}

export function storeCredential(profileName: string, token: string): "os_credential_store" {
  if (!token) throw new Error("Cannot store empty credential");
  if (process.platform === "win32") {
    const target = dpapiFile(profileName);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    // Encrypt with Windows DPAPI CurrentUser scope; secret passes over stdin only.
    const script = [
      "Add-Type -AssemblyName System.Security",
      "$secret = [Console]::In.ReadToEnd().Trim()",
      "$bytes = [Text.Encoding]::UTF8.GetBytes($secret)",
      "$enc = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
      "[IO.File]::WriteAllBytes($env:AETHER_DPAPI_PATH, $enc)"
    ].join("; ");
    const res = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      input: token,
      encoding: "utf8",
      env: { ...process.env, AETHER_DPAPI_PATH: target },
      windowsHide: true
    });
    if (res.status !== 0) {
      throw new Error("Could not save credential using Windows DPAPI. Set AETHER_MCP_TOKEN in your private environment instead.");
    }
    return "os_credential_store";
  }

  if (process.platform === "darwin") {
    const res = spawnSync("security", ["-i"], {
      input: `add-generic-password -U -s aether-mcp -a "${profileName}" -w "${token}"\n`,
      encoding: "utf8"
    });
    if (res.status !== 0) {
      throw new Error("Could not save credential in macOS Keychain. Set AETHER_MCP_TOKEN in your private environment instead.");
    }
    return "os_credential_store";
  }

  const res = spawnSync("secret-tool", ["store", "--label", `Aether MCP (${profileName})`, "service", "aether-mcp", "profile", profileName], {
    input: token,
    encoding: "utf8"
  });
  if (res.status !== 0) {
    throw new Error("OS keyring (secret-tool) is unavailable. Set AETHER_MCP_TOKEN in your private environment instead (plaintext disk storage is disabled).");
  }
  return "os_credential_store";
}

export function loadCredential(profileName: string): string | null {
  // Explicit private process environment fallback always supported without touching disk.
  const envToken = (process.env.AETHER_MCP_TOKEN || "").trim();
  if (envToken) return envToken;

  if (process.platform === "win32") {
    const target = dpapiFile(profileName);
    if (!fs.existsSync(target)) return null;
    const script = [
      "Add-Type -AssemblyName System.Security",
      "$enc = [IO.File]::ReadAllBytes($env:AETHER_DPAPI_PATH)",
      "$bytes = [System.Security.Cryptography.ProtectedData]::Unprotect($enc, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)",
      "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes))"
    ].join("; ");
    const res = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      encoding: "utf8",
      env: { ...process.env, AETHER_DPAPI_PATH: target },
      windowsHide: true
    });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim();
    return null;
  }

  if (process.platform === "darwin") {
    const res = spawnSync("security", ["find-generic-password", "-s", "aether-mcp", "-a", profileName, "-w"], {
      encoding: "utf8"
    });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim();
    return null;
  }

  const res = spawnSync("secret-tool", ["lookup", "service", "aether-mcp", "profile", profileName], {
    encoding: "utf8"
  });
  if (res.status === 0 && res.stdout.trim()) return res.stdout.trim();
  return null;
}

export function redactForStderr(text: string): string {
  return text
    .replace(/aether_mcp_[A-Za-z0-9_-]+/g, "aether_mcp_[REDACTED]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/mongodb(?:\+srv)?:\/\/[^@\s]+@/gi, "mongodb://[REDACTED]@");
}
