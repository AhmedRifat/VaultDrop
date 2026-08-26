import test from "node:test";
import assert from "node:assert/strict";
import { createUploadApi } from "./http-api.mjs";
import { LocalObjectStore } from "./storage.mjs";
import { LocalMetadataStore } from "./metadata-local.mjs";
import { UploadService } from "./upload-service.mjs";

test("local HTTP API creates, uploads, finalizes, and returns a key-free share link", async (t) => {
  const server = createUploadApi({ service: new UploadService({ metadata: new LocalMetadataStore(), objects: new LocalObjectStore() }), publicOrigin: "http://test" });
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const created = await fetch(`${base}/api/upload-sessions`, { method: "POST", body: JSON.stringify({ tier: "free", declaredBytes: 6 }), headers: { "content-type": "application/json" } });
  assert.equal(created.status, 201);
  const session = await created.json();
  assert.equal(session.upload.url.includes("#"), false);
  const part = await fetch(`${base}/api/upload-sessions/${session.uploadId}/parts/1`, { method: "PUT", body: Buffer.from("secret") });
  assert.equal(part.status, 200);
  const finalized = await fetch(`${base}/api/upload-sessions/${session.uploadId}/finalize`, { method: "POST" });
  const result = await finalized.json();
  assert.equal(finalized.status, 200);
  assert.equal(result.shareUrl, `http://test/share/${session.shareSlug}`);
  assert.equal(JSON.stringify(result).includes("secret"), false);
});

test("HTTP API returns stable expiry errors", async (t) => {
  let now = new Date("2026-01-01T00:00:00Z");
  const service = new UploadService({ metadata: new LocalMetadataStore(), objects: new LocalObjectStore(), clock: () => now });
  const server = createUploadApi({ service });
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const created = await fetch(`${base}/api/upload-sessions`, { method: "POST", body: JSON.stringify({ tier: "anonymous", declaredBytes: 1 }), headers: { "content-type": "application/json" } });
  const session = await created.json();
  now = new Date("2026-01-02T00:00:01Z");
  const response = await fetch(`${base}/api/upload-sessions/${session.uploadId}/parts/1`, { method: "PUT", body: Buffer.from("x") });
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), { error: "SHARE_EXPIRED" });
});

test("HTTP API exposes health and restricted CORS without secrets", async (t) => {
  const server = createUploadApi({ service: new UploadService({ metadata: new LocalMetadataStore(), objects: new LocalObjectStore() }), allowedOrigin: "https://preview.example" });
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const health = await fetch(`${base}/healthz`, { headers: { origin: "https://preview.example" } });
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
  assert.equal(health.headers.get("access-control-allow-origin"), "https://preview.example");
  const blocked = await fetch(`${base}/healthz`, { headers: { origin: "https://evil.example" } });
  assert.equal(blocked.headers.get("access-control-allow-origin"), null);
});
