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

test("Supabase transport failures are classified without provider response leakage", async () => {
  const store = new SupabaseStorage({ url: "https://project.supabase.co", serviceRoleKey: "redacted", bucket: "private", fetchImpl: async () => { throw new Error("network detail with secret"); } });
  await assert.rejects(() => store.uploadPart({ uploadId: "objects/opaque", partNumber: 1, ciphertext: new Uint8Array([1]) }), error => error.message === "SUPABASE_UPLOAD_FAILED" && error.providerStatus === undefined);
  await assert.rejects(() => store.getPart({ objectKey: "objects/opaque", partNumber: 1 }), /SUPABASE_DOWNLOAD_FAILED/);
});
