import { neon } from "@neondatabase/serverless";
import { createConfiguredWorker } from "./worker.mjs";

export default {
  async fetch(request, env, ctx) {
    if (!env?.DATABASE_URL || !env?.R2) return createConfiguredWorker()(request, env, ctx);
    const sql = neon(env.DATABASE_URL);
    return createConfiguredWorker({ sql, bucket: env.R2, publicOrigin: env.PUBLIC_ORIGIN || new URL(request.url).origin })(request, env, ctx);
  }
};
