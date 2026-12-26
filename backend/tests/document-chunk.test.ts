import test from "node:test";
import assert from "node:assert/strict";

Object.assign(process.env, {
  MONGODB_URI: process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/test",
  JWT_SECRET: process.env.JWT_SECRET || "test-secret-with-at-least-32-characters",
  NEO4J_URI: process.env.NEO4J_URI || "bolt://127.0.0.1:7687",
  NEO4J_USERNAME: process.env.NEO4J_USERNAME || "neo4j",
  NEO4J_PASSWORD: process.env.NEO4J_PASSWORD || "test"
});

const { cosineSimilarity, rankChunksByCosine } = await import("../services/documentChunk.service.js");

test("cosineSimilarity maps identical, orthogonal, and opposite vectors to [0, 1]", () => {
  assert.equal(cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
  assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0.5);
  assert.equal(cosineSimilarity([1, 0, 0], [-1, 0, 0]), 0);
  assert.equal(cosineSimilarity([0, 0], [1, 0]), 0);
});

test("rankChunksByCosine returns topK chunks ordered by descending similarity without embeddings", () => {
  const ranked = rankChunksByCosine([
    { projectId: "p", documentId: "d1", chunkIndex: 0, text: "unrelated", embedding: [0, 1, 0] },
    { projectId: "p", documentId: "d1", chunkIndex: 1, text: "exact payment match", embedding: [1, 0, 0] },
    { projectId: "p", documentId: "d1", chunkIndex: 2, text: "opposite", embedding: [-1, 0, 0] }
  ], [1, 0, 0], 2);

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0]?.chunkIndex, 1);
  assert.equal(ranked[0]?.similarity, 1);
  assert.equal(ranked[1]?.chunkIndex, 0);
  assert.equal("embedding" in ranked[0]!, false);
});
