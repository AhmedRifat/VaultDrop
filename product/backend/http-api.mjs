import http from "node:http";
import { UploadService } from "./upload-service.mjs";

const errorStatus = new Set(["FILE_TOO_LARGE", "FILE_COUNT_EXCEEDED", "EXPIRY_OUT_OF_RANGE", "CUSTOM_EXPIRY_NOT_ALLOWED", "SHARE_EXPIRED", "SIZE_MISMATCH"]);
async function read(req, maxBytes = 30_000_000) {
  const chunks = []; let total = 0;
  for await (const chunk of req) { total += chunk.length; if (total > maxBytes) throw new Error("FILE_TOO_LARGE"); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
function send(res, status, body, headers = {}) { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...headers }); res.end(JSON.stringify(body)); }

export function createUploadApi({ service, publicOrigin = "", allowedOrigin = "" }) {
  if (!(service instanceof UploadService)) throw new Error("UPLOAD_SERVICE_REQUIRED");
  return http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    const cors = origin && (!allowedOrigin || origin === allowedOrigin)
      ? { "access-control-allow-origin": origin, "access-control-allow-methods": "GET,POST,PUT,OPTIONS", "access-control-allow-headers": "content-type,x-upload-part,x-upload-nonce,x-upload-aad", "vary": "Origin" }
      : {};
    try {
      const url = new URL(req.url, "http://local");
      if (req.method === "OPTIONS") return send(res, 204, {}, cors);
      if (req.method === "GET" && (url.pathname === "/healthz" || url.pathname === "/api/health")) return send(res, 200, { status: "ok" }, cors);
      let match = url.pathname.match(/^\/api\/upload-sessions$/);
      if (req.method === "POST" && match) {
        const input = JSON.parse((await read(req, 64_000)).toString("utf8") || "{}");
        const result = await service.createSession(input);
        return send(res, 201, result, cors);
      }
      match = url.pathname.match(/^\/api\/upload-sessions\/([^/]+)\/parts\/([0-9]+)$/);
      if (req.method === "PUT" && match) {
        const result = await service.uploadPart({ uploadId: match[1], partNumber: Number(match[2]), ciphertext: await read(req) });
        return send(res, 200, result, cors);
      }
      match = url.pathname.match(/^\/api\/upload-sessions\/([^/]+)\/finalize$/);
      if (req.method === "POST" && match) {
        const result = await service.finalize({ uploadId: match[1] });
        if (publicOrigin && result.shareUrl) result.shareUrl = `${publicOrigin}${result.shareUrl}`;
        return send(res, 200, result, cors);
      }
      return send(res, 404, { error: "NOT_FOUND" }, cors);
    } catch (error) {
      const code = errorStatus.has(error.message) ? error.message : "UPLOAD_REQUEST_INVALID";
      return send(res, code === "UPLOAD_REQUEST_INVALID" ? 400 : 422, { error: code });
    }
  });
}
