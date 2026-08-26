import { UploadService } from "./upload-service.mjs";
import { NeonMetadataStore } from "./neon-metadata.mjs";
import { R2BindingStore } from "./r2-binding.mjs";

const known = new Set(["FILE_TOO_LARGE", "FILE_COUNT_EXCEEDED", "EXPIRY_OUT_OF_RANGE", "CUSTOM_EXPIRY_NOT_ALLOWED", "SHARE_EXPIRED", "SIZE_MISMATCH", "QUOTA_EXCEEDED", "UPLOAD_NOT_FOUND", "SUPABASE_UPLOAD_FAILED", "SUPABASE_DOWNLOAD_FAILED", "SUPABASE_PROVIDER_NOT_CONFIGURED", "PROVIDER_SCHEMA_MISMATCH"]);
export function classifyWorkerError(error, stage = "request") {
  const message = String(error?.message || "");
  if (/column .* does not exist|relation .* does not exist/i.test(message) || message === "PROVIDER_SCHEMA_MISMATCH") return "schema";
  if (/PROVIDER|SUPABASE|NEON|R2|OBJECT_PROVIDER|OBJECT_NOT_FOUND/.test(message)) return "provider";
  if (/FILE_|QUOTA|EXPIRY|SHARE_EXPIRED|SIZE_MISMATCH/.test(message)) return "policy";
  return stage === "upload" || stage === "finalize" ? "upload" : "request";
}
function response(body, status, cors = {}) { return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...cors } }); }
function cors(request, env) { const origin = request.headers.get("origin"); const allowed = env.ALLOWED_ORIGINS?.split(",").map((x) => x.trim().replace(/\/$/, "")).filter(Boolean) || []; if (!origin || !allowed.includes(origin.replace(/\/$/, ""))) return {}; return { "access-control-allow-origin": origin, "access-control-allow-methods": "GET,POST,PUT,OPTIONS", "access-control-allow-headers": "content-type,x-upload-part,x-upload-nonce,x-upload-aad", "vary": "Origin" }; }
function configured(env, metadata, objects) { return Boolean((env?.DB && env?.R2) || (metadata && objects)); }
async function body(request, max = 30_000_000) { const value = await request.arrayBuffer(); if (value.byteLength > max) throw new Error("FILE_TOO_LARGE"); return new Uint8Array(value); }

export function createWorkerHandler({ metadata, objects, publicOrigin = "" } = {}) {
  return async function fetch(request, env = {}) {
    const headers = cors(request, env); const requestId = globalThis.crypto?.randomUUID?.() || `req-${Date.now()}`; const url = new URL(request.url); let stage = "request";
    try {
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
      if (url.pathname === "/healthz") {
        const providers = { metadata: Boolean(env.DB || metadata), objects: Boolean(env.R2 || objects) };
        if (url.searchParams.get("deep") !== "1") return response({ status: configured(env, metadata, objects) ? "ok" : "degraded", providers }, configured(env, metadata, objects) ? 200 : 503, headers);
        if (!configured(env, metadata, objects) || typeof objects?.probe !== "function") return response({ status: "degraded", errorClass: "provider" }, 503, headers);
        try { const probe = await objects.probe(); return response({ status: "ok", providerStatus: Number(probe.providerStatus) }, 200, headers); }
        catch (error) { return response({ status: "degraded", ...(Number.isInteger(error.providerStatus) ? { providerStatus: error.providerStatus } : {}), errorClass: error.errorClass || "provider" }, 503, headers); }
      }
      if (!metadata || !objects) return response({ error: "PROVIDER_NOT_CONFIGURED" }, 503, headers);
      const service = new UploadService({ metadata, objects });
      let match = url.pathname.match(/^\/api\/upload-sessions$/);
      if (request.method === "POST" && match) { stage = "create"; const result = await service.createSession(await request.json()); result.upload.url = `/api/upload-sessions/${result.uploadId}/parts`; return response(result, 201, { ...headers, "x-request-id": requestId }); }
      match = url.pathname.match(/^\/api\/upload-sessions\/([^/]+)\/parts$/);
      if (request.method === "PUT" && match) { stage = "upload"; return response(await service.uploadPart({ uploadId: match[1], partNumber: Number(request.headers.get("x-upload-part")) + 1, ciphertext: await body(request) }), 200, { ...headers, "x-request-id": requestId }); }
      match = url.pathname.match(/^\/api\/upload-sessions\/([^/]+)\/parts\/([0-9]+)$/);
      if (request.method === "PUT" && match) return response(await service.uploadPart({ uploadId: match[1], partNumber: Number(match[2]) + 1, ciphertext: await body(request) }), 200, headers);
      match = url.pathname.match(/^\/api\/upload-sessions\/([^/]+)\/finalize$/);
      if (request.method === "POST" && match) { stage = "finalize"; const result = await service.finalize({ uploadId: match[1] }); if (publicOrigin) result.shareUrl = `${publicOrigin}${result.shareUrl}`; return response(result, 200, { ...headers, "x-request-id": requestId }); }
      match = url.pathname.match(/^\/api\/shares\/([^/]+)$/);
      if (request.method === "GET" && match) return response(await service.shareDescriptor(match[1], { publicOrigin }), 200, headers);
      match = url.pathname.match(/^\/api\/shares\/([^/]+)\/download$/);
      if (request.method === "GET" && match) { const record = await metadata.getBySlug(match[1]); if (!record || record.status !== "active" || new Date(record.expiresAt) <= new Date()) throw new Error("SHARE_EXPIRED"); const part = Number(url.searchParams.get("part")); if (!Number.isInteger(part) || part < 1) throw new Error("PART_REQUIRED"); const object = await objects.getPart({ objectKey: record.objectKey, partNumber: part }); return new Response(object.body, { status: 200, headers: { ...headers, "content-type": record.contentType || "application/octet-stream", "cache-control": "private, no-store" } }); }
      return response({ error: "NOT_FOUND" }, 404, headers);
    } catch (error) { const schemaFailure = /column .* does not exist|relation .* does not exist/i.test(error.message || ""); const code = known.has(error.message) ? error.message : schemaFailure ? "PROVIDER_SCHEMA_MISMATCH" : error.message === "PROVIDER_NOT_CONFIGURED" ? error.message : "REQUEST_INVALID"; const errorClass = classifyWorkerError(error, stage); console.warn(JSON.stringify({ event: "worker_request_failure", requestId, stage, errorClass, ...(Number.isInteger(error.providerStatus) ? { providerStatus: error.providerStatus } : {}) })); return response({ error: code, requestId }, ["PROVIDER_NOT_CONFIGURED", "SUPABASE_PROVIDER_NOT_CONFIGURED", "PROVIDER_SCHEMA_MISMATCH"].includes(code) ? 503 : 400, { ...headers, "x-request-id": requestId }); }
  };
}

export function createConfiguredWorker({ sql, bucket, metadata, objects, publicOrigin } = {}) { if (metadata && objects) return createWorkerHandler({ metadata, objects, publicOrigin }); if (!sql || !bucket) return createWorkerHandler(); return createWorkerHandler({ metadata: new NeonMetadataStore({ sql }), objects: new R2BindingStore({ bucket }), publicOrigin }); }
