import { createHash, randomBytes, randomUUID } from "node:crypto";

function opaqueKey() { return `objects/${randomUUID()}-${randomBytes(16).toString("hex")}`; }
function checksum(ciphertext) { return createHash("sha256").update(ciphertext).digest("hex"); }

export class LocalObjectStore {
  constructor() { this.objects = new Map(); }
  async createUpload({ objectKey, sizeBytes, checksum: expectedChecksum }) { this.objects.set(objectKey, { chunks: [], sizeBytes, checksum: expectedChecksum }); return { uploadId: randomUUID() }; }
  async put({ objectKey, ciphertext }) { this.objects.set(objectKey, { ciphertext: Buffer.from(ciphertext), sizeBytes: ciphertext.length, checksum: checksum(ciphertext) }); return { etag: checksum(ciphertext) }; }
  async complete({ objectKey }) { if (!this.objects.has(objectKey)) throw new Error("OBJECT_NOT_FOUND"); return { confirmed: true }; }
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
