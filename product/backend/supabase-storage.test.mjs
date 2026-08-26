import test from "node:test";
import assert from "node:assert/strict";
import { SupabaseStorage } from "./supabase-storage.mjs";

test("Supabase adapter writes and reads opaque ciphertext parts without exposing service credentials", async () => {
  const calls = []; const blobs = new Map();
  const fetchImpl = async (url, init = {}) => { calls.push({ url, method: init.method || "GET", authorization: init.headers?.Authorization }); const key = decodeURIComponent(url.split("/object/private/")[1]); if (init.method === "POST") { blobs.set(key, new Uint8Array(init.body)); return new Response(null, { status: 200, headers: { etag: "etag-1" } }); } if (init.method === "DELETE") { blobs.delete(key); return new Response(null, { status: 200 }); } return new Response(blobs.get(key), { status: 200 }); };
  const store = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "redacted-test-secret", bucket: "private", fetchImpl });
  const upload = await store.createUpload({ objectKey: "objects/opaque-id" }); await store.uploadPart({ uploadId: upload.uploadId, objectKey: "objects/opaque-id", partNumber: 1, ciphertext: new Uint8Array([1, 2]) });
  const response = await store.getPart({ objectKey: "objects/opaque-id", partNumber: 1 }); assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2]); assert.equal(calls[1].url.includes("redacted-test-secret"), false); await store.delete({ objectKey: "objects/opaque-id", parts: [{ partNumber: 1 }] }); assert.equal(blobs.size, 0);
});

test("Supabase secret keys use apikey only, while legacy JWT keys retain bearer auth", async () => {
  const seen = [];
  const fetchImpl = async (_url, init = {}) => { seen.push(init.headers); return new Response(null, { status: 200, headers: { etag: "etag" } }); };
  const secret = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "sb_secret_redacted", bucket: "private", fetchImpl });
  await secret.uploadPart({ uploadId: "objects/opaque", partNumber: 1, ciphertext: new Uint8Array([1]) });
  assert.equal(seen[0].apikey, "sb_secret_redacted");
  assert.equal(seen[0].Authorization, undefined);
  const legacy = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "eyJhbGciOiJIUzI1NiJ9.legacy", bucket: "private", fetchImpl });
  await legacy.uploadPart({ uploadId: "objects/opaque", partNumber: 1, ciphertext: new Uint8Array([1]) });
  assert.equal(seen[1].apikey, "eyJhbGciOiJIUzI1NiJ9.legacy");
  assert.equal(seen[1].Authorization, "Bearer eyJhbGciOiJIUzI1NiJ9.legacy");
});

test("Supabase bucket probe uses authenticated key headers without exposing provider data", async () => {
  const seen = [];
  const fetchImpl = async (url, init = {}) => { seen.push({ url, headers: init.headers }); return new Response(JSON.stringify({ id: "private" }), { status: 200 }); };
  const secret = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "sb_secret_redacted", bucket: "private", fetchImpl });
  assert.deepEqual(await secret.probe(), { providerStatus: 200 });
  assert.equal(seen[0].url, "https://project.supabase.co/storage/v1/bucket/private");
  assert.equal(seen[0].headers.apikey, "sb_secret_redacted"); assert.equal(seen[0].headers.Authorization, undefined);
  const legacy = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "legacy.jwt.redacted", bucket: "private", fetchImpl });
  await legacy.probe(); assert.equal(seen[1].headers.Authorization, "Bearer legacy.jwt.redacted");
});

test("Supabase storage requests use the dedicated host when configured and project fallback otherwise", async () => {
  const urls = [];
  const fetchImpl = async (url) => { urls.push(url); return new Response(null, { status: 200 }); };
  const dedicated = new SupabaseStorage({ url: "https://project.supabase.co", storageUrl: " https://project.storage.supabase.co/ ", serviceRoleKey: "sb_secret_redacted", bucket: "private", fetchImpl });
  await dedicated.probe(); await dedicated.getPart({ objectKey: "objects/opaque", partNumber: 1 });
  assert.equal(urls[0], "https://project.storage.supabase.co/storage/v1/bucket/private"); assert.match(urls[1], /^https:\/\/project\.storage\.supabase\.co\/storage\/v1\/object\/private\//);
  const fallback = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "sb_secret_redacted", bucket: "private", fetchImpl });
  await fallback.probe(); assert.equal(urls[2], "https://project.supabase.co/storage/v1/bucket/private");
});

test("Supabase configuration trims deployment whitespace before probing", async () => {
  let call;
  const store = new SupabaseStorage({ url: " https://project.supabase.co/\n", serviceRoleKey: " legacy.jwt.redacted\r\n", bucket: " private \t", fetchImpl: async (url, init) => { call = { url, headers: init.headers }; return new Response(null, { status: 200 }); } });
  assert.deepEqual(await store.probe(), { providerStatus: 200 });
  assert.equal(call.url, "https://project.supabase.co/storage/v1/bucket/private");
  assert.equal(call.headers.apikey, "legacy.jwt.redacted");
  assert.equal(call.headers.Authorization, "Bearer legacy.jwt.redacted");
});

test("Supabase probe classifies fetch exceptions without leaking details", async () => {
  const store = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "legacy.jwt.redacted", bucket: "private", fetchImpl: async () => { throw new TypeError("Invalid URL with secret details"); } });
  await assert.rejects(() => store.probe(), error => error.message === "SUPABASE_HEALTH_PROBE_FAILED" && error.errorClass === "invalid_url" && !error.message.includes("secret"));
});

test("Supabase default transport calls globalThis.fetch through a wrapper", async () => {
  const originalFetch = globalThis.fetch; let called = false;
  globalThis.fetch = async (url, init) => { called = true; assert.equal(url, "https://project.supabase.co/storage/v1/bucket/private"); assert.equal(init.method, "GET"); return new Response(null, { status: 200 }); };
  try {
    const store = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "sb_secret_redacted", bucket: "private" });
    assert.deepEqual(await store.probe(), { providerStatus: 200 }); assert.equal(called, true);
  } finally { globalThis.fetch = originalFetch; }
});

test("Supabase transport failures are classified without provider response leakage", async () => {
  const store = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "redacted", bucket: "private", fetchImpl: async () => { throw new Error("network detail with secret"); } });
  await assert.rejects(() => store.uploadPart({ uploadId: "objects/opaque", partNumber: 1, ciphertext: new Uint8Array([1]) }), error => error.message === "SUPABASE_UPLOAD_FAILED" && error.providerStatus === undefined);
  await assert.rejects(() => store.getPart({ objectKey: "objects/opaque", partNumber: 1 }), /SUPABASE_DOWNLOAD_FAILED/);
});
