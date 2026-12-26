import test from "node:test";
import assert from "node:assert/strict";

Object.assign(process.env, {
  MONGODB_URI: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/test",
  JWT_SECRET: process.env.JWT_SECRET || "test-secret-with-at-least-32-characters",
  NEO4J_URI: process.env.NEO4J_URI || "bolt://127.0.0.1:7687",
  NEO4J_USERNAME: process.env.NEO4J_USERNAME || "neo4j",
  NEO4J_PASSWORD: process.env.NEO4J_PASSWORD || "test"
});

const {
  normalizeRelativePath,
  isIgnoredActivityPath,
  parseGitRemoteRepo,
  extractChangedSymbols,
  mapChangedFileToRequirements,
  checkRepoMatch
} = await import("../services/activity.service.js");

test("normalizes relative paths and blocks traversal or secret files", () => {
  assert.equal(normalizeRelativePath(".\\src\\orders\\api.ts"), "src/orders/api.ts");
  assert.equal(normalizeRelativePath("../../etc/passwd"), "");
  assert.equal(normalizeRelativePath("/abs/path.ts"), "abs/path.ts");
  assert.equal(isIgnoredActivityPath("src/orders/api.ts"), false);
  assert.equal(isIgnoredActivityPath("backend/.env"), true);
  assert.equal(isIgnoredActivityPath("backend/secrets/github-private-key.pem"), true);
  assert.equal(isIgnoredActivityPath("node_modules/react/index.js"), true);
  assert.equal(isIgnoredActivityPath(".next/server/app.js"), true);
  assert.equal(isIgnoredActivityPath("package-lock.json"), true);
});

test("parses GitHub HTTPS and SSH remote URLs into owner/repo", () => {
  assert.equal(parseGitRemoteRepo("https://github.com/Shubham23593/ShopWise_7883.git"), "Shubham23593/ShopWise_7883");
  assert.equal(parseGitRemoteRepo("https://github.com/ValayaDase/aether-project"), "ValayaDase/aether-project");
  assert.equal(parseGitRemoteRepo("git@github.com:Shubham23593/ShopWise_7883.git"), "Shubham23593/ShopWise_7883");
  assert.equal(parseGitRemoteRepo("https://gitlab.com/org/repo.git"), null);
});

test("extracts changed function, class, and Express route symbols from diff hunks", () => {
  const diff = [
    "+++ b/backend/routes/product.js",
    "+export function searchProducts(query) {",
    "+router.get('/search', async (req, res) => {",
    "+def calculate_discount(price):"
  ].join("\n");
  const symbols = extractChangedSymbols(diff);
  assert.ok(symbols.includes("searchProducts"));
  assert.ok(symbols.includes("GET /search"));
  assert.ok(symbols.includes("calculate_discount"));
});

test("maps changed files to accepted traces first, skips rejected traces, and falls back to keywords", () => {
  const reqSearch = { _id: "r1", requirementId: "REQ-003", description: "Users can search products by keyword and filter results" };
  const reqCart = { _id: "r2", requirementId: "REQ-010", description: "Customers can update shopping cart quantities before checkout" };
  const reqRejected = { _id: "r3", requirementId: "REQ-099", description: "Unrelated legacy export requirement" };

  const matches = mapChangedFileToRequirements({
    filePath: "backend/routes/product.js",
    changedSymbols: ["searchProducts", "cartQuantity"],
    diffText: "+export function searchProducts() {}",
    traces: [
      { requirementId: "r1", requirementName: "REQ-003", nodePath: "backend/routes/product.js", nodeName: "GET /search", confidence: 0.83, evidence: ["search"], status: "accepted" },
      { requirementId: "r3", requirementName: "REQ-099", nodePath: "backend/routes/product.js", nodeName: "oldFn", confidence: 0.9, evidence: ["legacy"], status: "rejected" }
    ],
    requirements: [reqSearch, reqCart, reqRejected]
  });

  assert.equal(matches[0]?.requirementName, "REQ-003");
  assert.equal(matches[0]?.matchSource, "trace_accepted");
  assert.ok(matches.some((m) => m.requirementName === "REQ-010" && m.matchSource === "keyword"));
  assert.ok(!matches.some((m) => m.requirementName === "REQ-099"));
});

test("checkRepoMatch identifies matched, mismatched, and unknown repositories", () => {
  assert.equal(checkRepoMatch("Shubham23593/ShopWise_7883", "shubham23593/shopwise_7883"), "matched");
  assert.equal(checkRepoMatch("Shubham23593/ShopWise_7883", "Shubham23593/aether-project"), "mismatch");
  assert.equal(checkRepoMatch("Shubham23593/ShopWise_7883", ""), "unknown");
  assert.equal(checkRepoMatch(null, "Shubham23593/aether-project"), "unknown");
});
