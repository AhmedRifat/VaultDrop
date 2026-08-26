import { createHash, randomBytes, randomUUID } from "node:crypto";

function opaqueKey() { return `objects/${randomUUID()}-${randomBytes(16).toString("hex")}`; }
function checksum(ciphertext) { return createHash("sha256").update(ciphertext).digest("hex"); }

export class LocalObjectStore {
  constructor() { this.objects = new Map(); this.uploads = new Map(); this.capability = "local-buffer"; }
  async createUpload({ objectKey, sizeBytes }) { const uploadId = randomUUID(); this.uploads.set(uploadId, { objectKey, sizeBytes, parts: new Map() }); return { uploadId }; }
  async uploadPart({ uploadId, partNumber, ciphertext }) { this.uploads.get(uploadId).parts.set(partNumber, new Uint8Array(ciphertext)); return { etag: checksum(ciphertext), sizeBytes: ciphertext.length }; }
  async put({ objectKey, ciphertext }) { this.objects.set(objectKey, { ciphertext: Buffer.from(ciphertext), sizeBytes: ciphertext.length, checksum: checksum(ciphertext) }); return { etag: checksum(ciphertext) }; }
  async complete({ uploadId, objectKey }) { const upload = this.uploads.get(uploadId); if (upload) { const parts = [...upload.parts.entries()].sort((a, b) => a[0] - b[0]).map((entry) => entry[1]); const total = parts.reduce((n, part) => n + part.length, 0); const data = new Uint8Array(total); let offset = 0; for (const part of parts) { data.set(part, offset); offset += part.length; } this.objects.set(objectKey, { ciphertext: data, sizeBytes: total, checksum: checksum(data) }); this.uploads.delete(uploadId); return { confirmed: true, sizeBytes: total, checksum: checksum(data) }; } if (!this.objects.has(objectKey)) throw new Error("OBJECT_NOT_FOUND"); return { confirmed: true }; }
  async get({ objectKey }) { const object = this.objects.get(objectKey); if (!object) throw new Error("OBJECT_NOT_FOUND"); return { body: new Uint8Array(object.ciphertext) }; }
  async delete({ objectKey }) { this.objects.delete(objectKey); return { confirmed: true }; }
  async presignPut({ objectKey, expiresInSeconds }) { return { method: "PUT", url: `local://upload/${encodeURIComponent(objectKey)}`, expiresInSeconds }; }
}

export class R2ObjectStore {
  constructor({ client, bucket }) { this.client = client; this.bucket = bucket; }
  async presignPut({ objectKey, expiresInSeconds }) {
    if (!this.client?.presignPut) throw new Error("R2_PRESIGNER_NOT_CONFIGURED");
    return this.client.presignPut({ bucket: this.bucket, key: objectKey, expiresInSeconds });
  }
  async delete({ objectKey }) { return this.client.deleteObject({ bucket: this.bucket, key: objectKey }); }
}

export function newObjectKey() { return opaqueKey(); }
export { checksum };
