import test from "node:test";
import assert from "node:assert/strict";
import { UploadService } from "./upload-service.mjs";

test("expiry cleanup forwards persisted Supabase part descriptors", async () => {
  const deleted = []; const metadata = { async expiredOrDeleting() { return [{ id: "share-1", objectKey: "objects/opaque", parts: [{ partNumber: 1 }, { partNumber: 2 }] }]; }, async markDeleted() {} };
  const objects = { capability: "supabase-parts", async delete(input) { deleted.push(input); return { confirmed: true }; } };
  await new UploadService({ metadata, objects }).expireAndDelete();
  assert.deepEqual(deleted, [{ objectKey: "objects/opaque", parts: [{ partNumber: 1 }, { partNumber: 2 }] }]);
});
