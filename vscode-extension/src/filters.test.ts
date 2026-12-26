import test from "node:test";
import assert from "node:assert/strict";
import { extractChangedSymbols, isIgnoredPath, normalizeRelativePath, parseGitRemoteRepo, summarizeDiff } from "./filters";

test("extension filters normalize paths and exclude secrets/build folders", () => {
  assert.equal(normalizeRelativePath("src\\app\\page.js"), "src/app/page.js");
  assert.equal(normalizeRelativePath("../outside.js"), "");
  assert.equal(isIgnoredPath("src/app/page.js"), false);
  assert.equal(isIgnoredPath("backend/.env"), true);
  assert.equal(isIgnoredPath("backend/secrets/key.pem"), true);
  assert.equal(isIgnoredPath("node_modules/lodash/index.js"), true);
});

test("extension parses GitHub HTTPS and SSH remote URLs", () => {
  assert.equal(parseGitRemoteRepo("https://github.com/Shubham23593/ShopWise_7883.git"), "Shubham23593/ShopWise_7883");
  assert.equal(parseGitRemoteRepo("git@github.com:Shubham23593/ShopWise_7883.git"), "Shubham23593/ShopWise_7883");
  assert.equal(parseGitRemoteRepo("https://bitbucket.org/a/b.git"), null);
});

test("extension summarizes diff counts and extracts changed symbols", () => {
  const diff = [
    "diff --git a/api.js b/api.js",
    "--- a/api.js",
    "+++ b/api.js",
    "@@ -1,2 +1,4 @@",
    "-const oldVal = 1;",
    "+export function fetchOrders() {",
    "+  return [];",
    "+}"
  ].join("\n");
  const summary = summarizeDiff(diff);
  assert.equal(summary.addedLines, 3);
  assert.equal(summary.removedLines, 1);
  assert.ok(extractChangedSymbols(summary.hunks).includes("fetchOrders"));
});
