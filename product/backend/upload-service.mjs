import { randomBytes } from "node:crypto";
import { validateUploadPolicy } from "./entitlements.mjs";
import { newObjectKey, checksum } from "./storage.mjs";

export class UploadService {
  constructor({ metadata, objects, clock = () => new Date() }) { this.metadata = metadata; this.objects = objects; this.clock = clock; }
  async createSession({ tier = "anonymous", ownerAccountId = null, declaredBytes, fileCount = 1, expirySeconds }) {
    const { policy, expirySeconds: duration } = validateUploadPolicy({ tier, declaredBytes, fileCount, expirySeconds });
    const objectKey = newObjectKey();
    const shareId = randomBytes(16).toString("hex");
    const expiresAt = new Date(this.clock().getTime() + duration * 1000).toISOString();
    const shareSlug = randomBytes(10).toString("base64url");
    const record = { id: shareId, shareSlug, objectKey, ownerAccountId, tier, policyVersion: policy.version, status: "uploading", totalBytes: declaredBytes, fileCount, ciphertextSize: null, ciphertextChecksum: null, expiresAt, deletionState: "none", createdAt: this.clock().toISOString(), parts: {} };
    await this.metadata.insert(record);
    await this.objects.createUpload?.({ objectKey, sizeBytes: declaredBytes });
    const upload = await this.objects.presignPut({ objectKey, expiresInSeconds: 900 });
    return { uploadId: shareId, expiresAt, upload, objectId: shareId, shareSlug };
  }
  async uploadPart({ uploadId, partNumber, ciphertext }) {
    const record = await this.metadata.get(uploadId);
    if (!record || record.status !== "uploading") throw new Error("UPLOAD_NOT_FOUND");
    if (new Date(record.expiresAt) <= this.clock()) throw new Error("SHARE_EXPIRED");
    if (!Number.isInteger(partNumber) || partNumber < 1) throw new Error("INVALID_PART");
    if (!Buffer.isBuffer(ciphertext) || ciphertext.length === 0) throw new Error("CIPHERTEXT_REQUIRED");
    record.parts ||= {};
    record.parts[String(partNumber)] = Buffer.from(ciphertext);
    return { uploadId, partNumber, receivedBytes: ciphertext.length };
  }
  async finalize({ uploadId, ciphertext }) {
    const record = await this.metadata.get(uploadId);
    if (!record || record.status !== "uploading") throw new Error("UPLOAD_NOT_FOUND");
    if (new Date(record.expiresAt) <= this.clock()) throw new Error("SHARE_EXPIRED");
    if (!Buffer.isBuffer(ciphertext)) {
      ciphertext = Buffer.concat(Object.keys(record.parts || {}).sort((a, b) => Number(a) - Number(b)).map((part) => record.parts[part]));
    }
    if (ciphertext.length !== record.totalBytes) throw new Error("SIZE_MISMATCH");
    const digest = checksum(ciphertext);
    await this.objects.put?.({ objectKey: record.objectKey, ciphertext });
    await this.objects.complete({ objectKey: record.objectKey });
    await this.metadata.finalize(uploadId, { ciphertextSize: ciphertext.length, ciphertextChecksum: digest, status: "active" });
    return { uploadId, status: "active", shareSlug: record.shareSlug, shareUrl: `/share/${record.shareSlug}`, ciphertextSize: ciphertext.length, ciphertextChecksum: digest };
  }
  async expireAndDelete() {
    const due = await this.metadata.expiredOrDeleting(this.clock());
    for (const record of due) { await this.objects.delete({ objectKey: record.objectKey }); await this.metadata.markDeleted(record.id); }
    return due.length;
  }
}
