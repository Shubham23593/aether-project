import { saveProfileMeta, storeCredential, validateTrustedApiUrl } from "./mcp-credentials.js";

function arg(name: string, fallback = ""): string {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx >= 0 && typeof process.argv[idx + 1] === "string") {
    return process.argv[idx + 1]!.trim();
  }
  return fallback;
}

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const projectId = arg("project");
  const clientType = arg("client", "antigravity");
  const name = arg("name", `${clientType} Agent`);
  const profileName = arg("profile", `${clientType}-default`).toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  const scope = arg("scope", "requirements_and_code");
  const rawApi = arg("api", process.env.AETHER_MCP_API_URL || "http://localhost:5000/api");

  if (!/^[a-f0-9]{24}$/i.test(projectId)) {
    console.error("Usage: npm run mcp:pair -- --project <projectId> [--client antigravity|cursor|claude_code|other] [--name \"My Agent\"] [--profile my-profile] [--scope requirements_only|requirements_and_code] [--api http://localhost:5000/api]");
    process.exit(1);
  }

  const apiUrl = validateTrustedApiUrl(rawApi);
  console.log(`Initiating pairing request for project ${projectId} (${clientType})...`);

  const initRes = await fetch(`${apiUrl}/mcp/pair/init`, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, clientType, clientLabel: clientType, name, profileName, scope }),
    signal: AbortSignal.timeout(15_000)
  });
  const initBody = (await initRes.json().catch(() => ({}))) as {
    success?: boolean;
    message?: string;
    data?: {
      pairingId: string;
      userCode: string;
      pollSecret: string;
      profileName: string;
      scope: string;
      expiresAt: string;
      reviewUrl: string;
    };
  };
  if (!initRes.ok || !initBody.data) {
    console.error(`Pairing init failed: ${initBody.message || initRes.status}`);
    process.exit(1);
  }

  const { pairingId, userCode, pollSecret, profileName: resolvedProfile, reviewUrl, expiresAt } = initBody.data;
  console.log("");
  console.log("=== Confirm Pairing in Aether Web App ===");
  console.log(`Verification Code: ${userCode}`);
  console.log(`Profile Name:      ${resolvedProfile}`);
  console.log(`Scope:             ${initBody.data.scope}`);
  console.log(`Expires At:        ${expiresAt}`);
  console.log(`Open in Browser:   ${reviewUrl}`);
  console.log("");
  console.log("Waiting for human confirmation in the signed-in Aether web app (Ctrl+C to cancel)...");

  const deadline = new Date(expiresAt).getTime();
  while (Date.now() < deadline) {
    await sleep(3000);
    const claimRes = await fetch(`${apiUrl}/mcp/pair/claim`, {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pairingId, pollSecret }),
      signal: AbortSignal.timeout(15_000)
    });
    const claimBody = (await claimRes.json().catch(() => ({}))) as {
      data?: {
        status: string;
        token?: string;
        connection?: { id: string; projectId: string; profileName: string; clientType: string; scope: string; expiresAt: string };
      };
      message?: string;
    };
    if (!claimRes.ok) {
      console.error(`Pairing claim error: ${claimBody.message || claimRes.status}`);
      process.exit(1);
    }
    const status = claimBody.data?.status;
    if (status === "pending") continue;
    if (status === "rejected" || status === "expired" || status === "consumed") {
      console.error(`Pairing ended with status: ${status}.`);
      process.exit(1);
    }
    if (status === "connected" && claimBody.data?.token && claimBody.data.connection) {
      const storage = storeCredential(resolvedProfile, claimBody.data.token);
      saveProfileMeta({
        profileName: resolvedProfile,
        apiUrl,
        projectId: claimBody.data.connection.projectId,
        clientType: claimBody.data.connection.clientType,
        connectionId: claimBody.data.connection.id
      });
      console.log("");
      console.log(`SUCCESS! Paired profile "${resolvedProfile}" (credential stored via ${storage}; NOT written in plaintext).`);
      console.log(`Non-secret env reference for your MCP client config:`);
      console.log(`  "AETHER_MCP_PROFILE": "${resolvedProfile}"`);
      console.log(`  "AETHER_MCP_API_URL": "${apiUrl}"`);
      console.log("You can now start your MCP client with the compiled backend/dist/scripts/mcp-server.js path.");
      process.exit(0);
    }
  }

  console.error("Pairing timed out waiting for confirmation.");
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : "Pairing failed");
  process.exit(1);
});
