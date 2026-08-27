import test from "node:test";
import assert from "node:assert/strict";
import { policyFor, validateUploadPolicy } from "./entitlements.mjs";
import { LocalObjectStore } from "./storage.mjs";
import { LocalMetadataStore } from "./metadata-local.mjs";
import { UploadService } from "./upload-service.mjs";

test("enforces anonymous/free/premium expiry policy", () => {
  assert.equal(policyFor("free").maxExpirySeconds, 7 * 86400);
  assert.equal(policyFor("premium").maxExpirySeconds, 30 * 86400);
  assert.throws(() => validateUploadPolicy({ tier: "free", declaredBytes: 1, expirySeconds: 8 * 86400 }), /EXPIRY_OUT_OF_RANGE/);
  assert.throws(() => validateUploadPolicy({ tier: "anonymous", declaredBytes: 1, expirySeconds: 2 * 86400 }), /CUSTOM_EXPIRY_NOT_ALLOWED/);
});

test("local adapter creates ciphertext-only upload and finalizes metadata", async () => {
  const metadata = new LocalMetadataStore();
  const objects = new LocalObjectStore();
  const service = new UploadService({ metadata, objects });
  const session = await service.createSession({ tier: "free", declaredBytes: 4 });
  assert.match(session.upload.url, /^local:\/\/upload\//);
  assert.equal(session.upload.url.includes("raw-key"), false);
  const result = await service.finalize({ uploadId: session.uploadId, ciphertext: Buffer.from("abcd") });
  assert.equal(result.status, "active");
  const record = await metadata.get(session.uploadId);
  assert.equal(record.ciphertextSize, 4);
  assert.equal(record.objectKey.startsWith("objects/"), true);
  assert.equal(JSON.stringify(record).includes("raw-key"), false);
});

test("generates readable collision-safe slugs while keeping the slug separate from encryption data", async () => {
  const metadata = new LocalMetadataStore();
  const objects = new LocalObjectStore();
  const candidates = ["fantasy-wizard-2254", "fantasy-wizard-2254", "sunny-comet-7311"];
  const service = new UploadService({ metadata, objects, slugFactory: () => candidates.shift() });
  const first = await service.createSession({ tier: "free", declaredBytes: 1 });
  const second = await service.createSession({ tier: "free", declaredBytes: 1 });
  assert.match(first.shareSlug, /^[a-z]+-[a-z]+-\d{4}$/);
  assert.equal(second.shareSlug, "sunny-comet-7311");
  assert.notEqual(first.shareSlug, second.shareSlug);
  assert.equal(first.upload.url.includes(first.shareSlug), false);
});

test("expired uploads are deleted idempotently", async () => {
  let now = new Date("2026-01-01T00:00:00Z");
  const metadata = new LocalMetadataStore();
  const objects = new LocalObjectStore();
  const service = new UploadService({ metadata, objects, clock: () => now });
  const session = await service.createSession({ tier: "anonymous", declaredBytes: 2 });
  await service.finalize({ uploadId: session.uploadId, ciphertext: Buffer.from("xy") });
  now = new Date("2026-01-02T00:00:01Z");
  assert.equal(await service.expireAndDelete(), 1);
  assert.equal(await service.expireAndDelete(), 0);
  assert.equal((await metadata.get(session.uploadId)).status, "deleted");
});
