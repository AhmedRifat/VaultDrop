import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerHandler, classifyWorkerError } from "./worker.mjs";
import { UploadService } from "./upload-service.mjs";
import { LocalMetadataStore } from "./metadata-local.mjs";
import { LocalObjectStore } from "./storage.mjs";
import { R2BindingStore } from "./r2-binding.mjs";

test("worker handler fails closed without providers and allows an explicit CORS origin", async () => {
  const handler = createWorkerHandler();
  const health = await handler(new Request("https://api.test/healthz"), { ALLOWED_ORIGINS: "https://app.test" });
  assert.equal(health.status, 503);
  const response = await handler(new Request("https://api.test/api/upload-sessions", { method: "POST", body: "{}", headers: { origin: "https://app.test" } }), { ALLOWED_ORIGINS: "https://app.test" });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("access-control-allow-origin"), "https://app.test");
});

test("deep health probes the configured object provider and redacts failures", async () => {
  let probes = 0;
  const handler = createWorkerHandler({ metadata: {}, objects: { async probe() { probes += 1; return { providerStatus: 200 }; } } });
  const shallow = await handler(new Request("https://api.test/healthz"), {});
  assert.equal(shallow.status, 200); assert.deepEqual((await shallow.json()).status, "ok"); assert.equal(probes, 0);
  const deep = await handler(new Request("https://api.test/healthz?deep=1"), {});
  assert.equal(deep.status, 200); assert.deepEqual(await deep.json(), { status: "ok", providerStatus: 200 }); assert.equal(probes, 1);
  const failed = createWorkerHandler({ metadata: {}, objects: { async probe() { const error = new Error("provider body secret"); error.providerStatus = 404; throw error; } } });
  const degraded = await failed(new Request("https://api.test/healthz?deep=1"), {});
  assert.equal(degraded.status, 503); assert.deepEqual(await degraded.json(), { status: "degraded", providerStatus: 404, errorClass: "provider" });
  const network = createWorkerHandler({ metadata: {}, objects: { async probe() { const error = new Error("network secret"); error.errorClass = "fetch_exception"; throw error; } } });
  const networkHealth = await network(new Request("https://api.test/healthz?deep=1"), {});
  assert.deepEqual(await networkHealth.json(), { status: "degraded", errorClass: "fetch_exception" });
});

test("worker fetch routes create, part, finalize, and retrieve without a URL key", async () => {
  const metadata = new LocalMetadataStore();
  const blobs = new Map(); const uploads = new Map(); const bucket = { async createMultipartUpload(key) { const parts = new Map(); const uploadId = `u-${key}`; uploads.set(uploadId, { key, parts }); return { uploadId }; }, async resumeMultipartUpload(key, uploadId) { const state = uploads.get(uploadId); if (!state || state.key !== key) return null; return { async uploadPart(number, data) { state.parts.set(number, new Uint8Array(data)); return { etag: `etag-${number}` }; }, async complete(list) { const ordered = list.sort((a, b) => a.partNumber - b.partNumber).map((part) => state.parts.get(part.partNumber)); const total = ordered.reduce((n, p) => n + p.length, 0); const joined = new Uint8Array(total); let offset = 0; for (const part of ordered) { joined.set(part, offset); offset += part.length; } blobs.set(key, joined); uploads.delete(uploadId); } }; }, async head(key) { return blobs.has(key) ? { size: blobs.get(key).length } : null; }, async get(key) { return blobs.has(key) ? { body: blobs.get(key) } : null; }, async delete(key) { blobs.delete(key); } };
  const objects = new R2BindingStore({ bucket, prefix: "test/" });
  const handler = createWorkerHandler({ metadata, objects, publicOrigin: "https://app.test" });
  const env = { ALLOWED_ORIGINS: "https://app.test" };
  const create = await handler(new Request("https://api.test/api/upload-sessions", { method: "POST", body: JSON.stringify({ tier: "anonymous", name: "photo.bin", contentType: "application/octet-stream", size: 3, manifest: { v: 1, alg: "AES-256-GCM", size: 1, parts: [{ index: 0, nonce: "nonce", aad: "aad", size: 3 }] } }), headers: { "content-type": "application/json", origin: "https://app.test" } }), env);
  assert.equal(create.status, 201); const session = await create.json(); assert.match(session.upload.url, /^\/api\/upload-sessions\/[^/]+\/parts$/);
  const part = await handler(new Request(`https://api.test/api/upload-sessions/${session.uploadId}/parts`, { method: "PUT", body: "abc", headers: { "x-upload-part": "0" } }), env); assert.equal(part.status, 200);
  const finish = await handler(new Request(`https://api.test/api/upload-sessions/${session.uploadId}/finalize`, { method: "POST" }), env); const result = await finish.json();
  assert.equal(result.shareUrl.startsWith("https://app.test/share/"), true); assert.equal(result.shareUrl.includes("#"), false);
  const descriptor = await handler(new Request(`https://api.test/api/shares/${result.shareSlug}`), env); assert.equal(descriptor.status, 200); const metadataResult = await descriptor.json(); assert.equal(metadataResult.name, "photo.bin"); assert.equal(metadataResult.manifest.parts[0].size, 3); assert.equal(JSON.stringify(metadata).includes("abc"), false);
  const retrieved = await handler(new Request(metadataResult.parts[0].downloadUrl), env); assert.equal(retrieved.status, 200); assert.equal(await retrieved.text(), "abc");
});

test("worker converts zero-based browser part indexes to one-based storage parts", async () => {
  const calls = [];
  const metadata = {
    async get() { return { id: "upload-1", status: "uploading", expiresAt: new Date(Date.now() + 60_000).toISOString(), providerUploadId: "provider-1" }; },
    async appendProviderPart(id, part) { calls.push({ id, part }); }
  };
  const objects = { capability: "supabase-parts", async uploadPart(input) { calls.push(input); return { etag: "etag", sizeBytes: input.ciphertext.length }; } };
  const handler = createWorkerHandler({ metadata, objects });
  const response = await handler(new Request("https://api.test/api/upload-sessions/upload-1/parts/0", { method: "PUT", body: new Uint8Array([1]), headers: { origin: "https://app.test", "x-upload-part": "0" } }), { ALLOWED_ORIGINS: "https://app.test" });
  assert.equal(response.status, 200);
  assert.equal(calls[0].partNumber, 1);
});

test("Neon adapter only emits parameterized metadata SQL", async () => {
  const calls = []; const sql = Object.assign(() => { throw new Error("tagged_template_path_not_used"); }, { query: async (query, params) => { calls.push({ query, params }); return []; } });
  const { NeonMetadataStore } = await import("./neon-metadata.mjs"); const store = new NeonMetadataStore({ sql });
  await store.getBySlug("opaque-slug");
  assert.equal(calls.length, 1); assert.equal(calls[0].query.includes("$1"), true); assert.deepEqual(calls[0].params, ["opaque-slug"]);
});

test("diagnostics classify provider failures without logging request data", async () => {
  assert.equal(classifyWorkerError(new Error("column manifest_jsonb does not exist"), "create"), "schema");
  assert.equal(classifyWorkerError(new Error("SUPABASE_UPLOAD_FAILED"), "upload"), "provider");
  const lines = []; const original = console.warn; console.warn = (line) => lines.push(line);
  try {
    const handler = createWorkerHandler({ metadata: { async insert() { throw new Error("column manifest_jsonb does not exist; DATABASE_URL=secret"); } }, objects: { capability: "supabase-parts" } });
    const requestBody = JSON.stringify({ name: "private.png", manifest: { parts: [{ size: 1, nonce: "raw-key", aad: "plain" }] } });
    const response = await handler(new Request("https://api.test/api/upload-sessions", { method: "POST", body: requestBody }), {});
    assert.equal(response.status, 503); assert.equal((await response.json()).error, "PROVIDER_SCHEMA_MISMATCH");
  } finally { console.warn = original; }
  assert.equal(lines.length, 1); assert.equal(lines[0].includes("DATABASE_URL"), false); assert.equal(lines[0].includes("private.png"), false); assert.equal(lines[0].includes("raw-key"), false); assert.match(lines[0], /"stage":"create"/); assert.match(lines[0], /"errorClass":"schema"/);
});
