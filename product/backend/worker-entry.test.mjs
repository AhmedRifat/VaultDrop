import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker-entry.mjs";
import { createConfiguredWorker } from "./worker.mjs";

test("Worker entry loads without credentials and fails closed", async () => {
  const response = await worker.fetch(new Request("https://api.test/healthz"), { ALLOWED_ORIGINS: "https://app.test" });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { status: "degraded", providers: { metadata: false, objects: false } });
});

test("configured worker factory has the fetch-handler shape used by the entrypoint", () => {
  const handler = createConfiguredWorker();
  assert.equal(typeof handler, "function");
});
