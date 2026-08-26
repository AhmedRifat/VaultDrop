export class SupabaseStorage {
  constructor({ url, storageUrl = url, serviceRoleKey, bucket, fetchImpl = (...args) => globalThis.fetch(...args) }) {
    const normalizedUrl = typeof url === "string" ? url.trim() : url;
    const normalizedStorageUrl = typeof storageUrl === "string" ? storageUrl.trim() : storageUrl;
    const normalizedKey = typeof serviceRoleKey === "string" ? serviceRoleKey.trim() : serviceRoleKey;
    const normalizedBucket = typeof bucket === "string" ? bucket.trim() : bucket;
    if (!normalizedUrl || !normalizedStorageUrl || !normalizedKey || !normalizedBucket) throw new Error("SUPABASE_PROVIDER_NOT_CONFIGURED");
    this.url = normalizedUrl.replace(/\/$/, ""); this.storageUrl = normalizedStorageUrl.replace(/\/$/, ""); this.serviceRoleKey = normalizedKey; this.bucket = normalizedBucket; this.fetch = fetchImpl; this.capability = "supabase-parts";
  }
  headers(extra = {}) {
    const headers = { apikey: this.serviceRoleKey, ...extra };
    // New sb_secret_* keys are opaque API keys, not JWTs. Sending them as a
    // bearer token can make Supabase reject an otherwise valid request.
    if (!this.serviceRoleKey.startsWith("sb_secret_")) headers.Authorization = `Bearer ${this.serviceRoleKey}`;
    return headers;
  }
  path(objectKey, partNumber) { return `${objectKey}/part-${partNumber}`; }
  endpoint(key) { return `${this.storageUrl}/storage/v1/object/${encodeURIComponent(this.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`; }
  static fetchErrorClass(error) { return error?.name === "TypeError" && /url|invalid/i.test(String(error?.message || "")) ? "invalid_url" : "fetch_exception"; }
  async createUpload({ objectKey }) { return { uploadId: objectKey }; }
  async probe() {
    let response;
    try { response = await this.fetch(`${this.storageUrl}/storage/v1/bucket/${encodeURIComponent(this.bucket)}`, { method: "GET", headers: this.headers() }); } catch (cause) { const error = new Error("SUPABASE_HEALTH_PROBE_FAILED"); error.errorClass = SupabaseStorage.fetchErrorClass(cause); throw error; }
    if (!response.ok) { const error = new Error("SUPABASE_HEALTH_PROBE_FAILED"); error.providerStatus = response.status; error.errorClass = "provider_http"; throw error; }
    return { providerStatus: response.status };
  }
  async uploadPart({ uploadId, partNumber, ciphertext }) {
    let response;
    try { response = await this.fetch(this.endpoint(this.path(uploadId, partNumber)), { method: "POST", headers: this.headers({ "content-type": "application/octet-stream", "x-upsert": "false" }), body: ciphertext }); } catch { throw new Error("SUPABASE_UPLOAD_FAILED"); }
    if (!response.ok) { const error = new Error("SUPABASE_UPLOAD_FAILED"); error.providerStatus = response.status; throw error; }
    return { etag: response.headers.get("etag") || `part-${partNumber}-${ciphertext.length}`, sizeBytes: ciphertext.length };
  }
  async complete({ parts }) { return { confirmed: true, sizeBytes: parts.reduce((total, part) => total + part.sizeBytes, 0), checksum: null }; }
  async getPart({ objectKey, partNumber }) { let response; try { response = await this.fetch(this.endpoint(this.path(objectKey, partNumber)), { headers: this.headers() }); } catch { throw new Error("SUPABASE_DOWNLOAD_FAILED"); } if (!response.ok) throw new Error("OBJECT_NOT_FOUND"); return response; }
  async delete({ objectKey, parts = [] }) { for (const part of parts) await this.fetch(this.endpoint(this.path(objectKey, part.partNumber)), { method: "DELETE", headers: this.headers() }); return { confirmed: true }; }
  async get() { throw new Error("SUPABASE_REQUIRES_PART_DOWNLOAD"); }
}
