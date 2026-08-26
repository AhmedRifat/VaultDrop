export class R2BindingStore {
  constructor({ bucket, prefix = "vaultdrop/prod/" }) { if (!bucket) throw new Error("R2_BUCKET_NOT_CONFIGURED"); this.bucket = bucket; this.prefix = prefix; this.capability = "multipart"; }
  key(objectKey) { return `${this.prefix}${objectKey}`; }
  async createUpload({ objectKey }) { const upload = await this.bucket.createMultipartUpload(this.key(objectKey)); return { uploadId: upload.uploadId }; }
  async uploadPart({ uploadId, objectKey, partNumber, ciphertext }) { const upload = await this.bucket.resumeMultipartUpload(this.key(objectKey), uploadId); if (!upload) throw new Error("R2_UPLOAD_NOT_FOUND"); const part = await upload.uploadPart(partNumber, ciphertext); return { etag: part.etag, sizeBytes: ciphertext.length }; }
  async put({ objectKey, ciphertext }) { await this.bucket.put(this.key(objectKey), ciphertext, { httpMetadata: { contentType: "application/octet-stream" } }); return { confirmed: true }; }
  async complete({ uploadId, objectKey, parts }) { const upload = await this.bucket.resumeMultipartUpload(this.key(objectKey), uploadId); if (!upload) throw new Error("R2_UPLOAD_NOT_FOUND"); await upload.complete(parts.map((part) => ({ partNumber: part.partNumber, etag: part.etag }))); const head = await this.bucket.head(this.key(objectKey)); return { confirmed: Boolean(head), sizeBytes: head?.size || 0 }; }
  async get({ objectKey }) { const object = await this.bucket.get(this.key(objectKey)); if (!object) throw new Error("OBJECT_NOT_FOUND"); return object; }
  async getPart({ objectKey }) { return this.get({ objectKey }); }
  async delete({ objectKey }) { await this.bucket.delete(this.key(objectKey)); return { confirmed: true }; }
  async abortIncomplete() { return { supported: true }; }
  async orphanCandidates() { return []; }
  async presignPut() { throw new Error("R2_BINDING_USES_WORKER_MEDIATED_UPLOAD"); }
}
