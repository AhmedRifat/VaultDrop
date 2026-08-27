import { randomBytes } from "node:crypto";
import { validateUploadPolicy } from "./entitlements.mjs";
import { newObjectKey, checksum } from "./storage.mjs";

const SLUG_ADJECTIVES = ["amber", "brave", "cosmic", "fancy", "frosty", "golden", "happy", "hidden", "lucky", "mystic", "quiet", "sunny"];
const SLUG_NOUNS = ["comet", "dragon", "forest", "galaxy", "harbor", "meadow", "phoenix", "river", "rocket", "sunrise", "wizard", " zephyr"].map((word) => word.trim());

function readableShareSlug() {
  const adjective = SLUG_ADJECTIVES[randomBytes(1)[0] % SLUG_ADJECTIVES.length];
  const noun = SLUG_NOUNS[randomBytes(1)[0] % SLUG_NOUNS.length];
  const number = 1000 + (randomBytes(2).readUInt16BE(0) % 9000);
  return `${adjective}-${noun}-${number}`;
}

function isUniqueViolation(error) { return error?.code === "23505" || error?.cause?.code === "23505"; }

export class UploadService {
  constructor({ metadata, objects, clock = () => new Date(), slugFactory = readableShareSlug }) { this.metadata = metadata; this.objects = objects; this.clock = clock; this.slugFactory = slugFactory; }
  async createSession({ tier = "anonymous", ownerAccountId = null, declaredBytes, fileCount = 1, expirySeconds, name = null, contentType = "application/octet-stream", manifest = null }) {
    const safeManifest = manifest && Array.isArray(manifest.parts) ? { v: manifest.v, alg: manifest.alg, size: manifest.size, chunkSize: manifest.chunkSize, parts: manifest.parts.map(({ index, nonce, aad, size }) => ({ index, nonce, aad, size })) } : null;
    if (safeManifest) declaredBytes = safeManifest.parts.reduce((total, part) => total + Number(part.size || 0), 0);
    const { policy, expirySeconds: duration } = validateUploadPolicy({ tier, declaredBytes, fileCount, expirySeconds });
    const objectKey = newObjectKey();
    const shareId = randomBytes(16).toString("hex");
    const expiresAt = new Date(this.clock().getTime() + duration * 1000).toISOString();
    let record;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const shareSlug = this.slugFactory();
      if (this.metadata.getBySlug && await this.metadata.getBySlug(shareSlug)) continue;
      record = { id: shareId, shareSlug, objectKey, ownerAccountId, name: typeof name === "string" ? name.slice(0, 255) : null, contentType: typeof contentType === "string" ? contentType.slice(0, 120) : "application/octet-stream", manifest: safeManifest, tier, policyVersion: policy.version, status: "uploading", totalBytes: declaredBytes, fileCount, ciphertextSize: null, ciphertextChecksum: null, expiresAt, deletionState: "none", createdAt: this.clock().toISOString(), providerUploadId: null, parts: [] };
      try { await this.metadata.insert(record); break; } catch (error) { if (!isUniqueViolation(error) || attempt === 4) throw error; record = null; }
    }
    if (!record) throw new Error("SHARE_SLUG_COLLISION");
    const providerUpload = await this.objects.createUpload({ objectKey, sizeBytes: declaredBytes });
    record.providerUploadId = providerUpload.uploadId;
    await this.metadata.setProviderUpload?.(shareId, providerUpload.uploadId);
    const upload = this.objects.capability === "local-buffer" ? { method: "PUT", url: `local://upload/${encodeURIComponent(objectKey)}`, expiresInSeconds: 900, mode: "local-buffer" } : { method: "PUT", url: null, expiresInSeconds: 900, mode: this.objects.capability };
    return { uploadId: shareId, expiresAt, upload, objectId: shareId, shareSlug: record.shareSlug };
  }
  async uploadPart({ uploadId, partNumber, ciphertext }) {
    const record = await this.metadata.get(uploadId);
    if (!record || record.status !== "uploading") throw new Error("UPLOAD_NOT_FOUND");
    if (new Date(record.expiresAt) <= this.clock()) throw new Error("SHARE_EXPIRED");
    if (!Number.isInteger(partNumber) || partNumber < 1) throw new Error("INVALID_PART");
    if (!ciphertext || typeof ciphertext.length !== "number" || ciphertext.length === 0) throw new Error("CIPHERTEXT_REQUIRED");
    if (!["multipart", "local-buffer", "supabase-parts"].includes(this.objects.capability)) throw new Error("OBJECT_PROVIDER_CAPABILITY_INVALID");
    const uploaded = await this.objects.uploadPart({ uploadId: record.providerUploadId, objectKey: record.objectKey, partNumber, ciphertext });
    const partRecord = { partNumber, ...uploaded };
    if (this.metadata.appendProviderPart) await this.metadata.appendProviderPart(uploadId, partRecord);
    else record.parts.push(partRecord);
    return { uploadId, partNumber, receivedBytes: ciphertext.length };
  }
  async finalize({ uploadId, ciphertext }) {
    const record = await this.metadata.get(uploadId);
    if (!record || record.status !== "uploading") throw new Error("UPLOAD_NOT_FOUND");
    if (new Date(record.expiresAt) <= this.clock()) throw new Error("SHARE_EXPIRED");
    if (ciphertext && ciphertext.length !== record.totalBytes) throw new Error("SIZE_MISMATCH");
    const digest = ciphertext ? checksum(ciphertext) : null;
    if (ciphertext && this.objects.capability === "local-buffer") await this.objects.put({ objectKey: record.objectKey, ciphertext });
    const completed = await this.objects.complete({ uploadId: record.providerUploadId, objectKey: record.objectKey, parts: record.parts });
    const finalChecksum = digest || completed.checksum || null;
    await this.metadata.finalize(uploadId, { ciphertextSize: completed.sizeBytes || ciphertext?.length || record.totalBytes, ciphertextChecksum: finalChecksum, status: "active" });
    return { uploadId, status: "active", shareSlug: record.shareSlug, shareUrl: `/share/${record.shareSlug}`, ciphertextSize: completed.sizeBytes || ciphertext?.length || record.totalBytes, ciphertextChecksum: finalChecksum };
  }
  async expireAndDelete() {
    const due = await this.metadata.expiredOrDeleting(this.clock());
    for (const record of due) { await this.objects.delete({ objectKey: record.objectKey, parts: record.parts || [] }); await this.metadata.markDeleted(record.id); }
    return due.length;
  }
  async shareDescriptor(slug, { publicOrigin = "" } = {}) {
    const record = await this.metadata.getBySlug(slug);
    if (!record || record.status !== "active" || new Date(record.expiresAt) <= this.clock()) throw new Error("SHARE_EXPIRED");
    const parts = (Array.isArray(record.parts) ? record.parts : []).map((part) => ({ index: part.partNumber - 1, size: part.sizeBytes, downloadUrl: `${publicOrigin}/api/shares/${encodeURIComponent(slug)}/download?part=${part.partNumber}` }));
    return { name: record.name, contentType: record.contentType, expiresAt: record.expiresAt, manifest: record.manifest, parts, downloadUrl: `${publicOrigin}/api/shares/${encodeURIComponent(slug)}/download` };
  }
}
