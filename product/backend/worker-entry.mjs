import { neon } from "@neondatabase/serverless";
import { createConfiguredWorker } from "./worker.mjs";
import { NeonMetadataStore } from "./neon-metadata.mjs";
import { SupabaseStorage } from "./supabase-storage.mjs";

export default {
  async fetch(request, env, ctx) {
    if (!env?.DATABASE_URL || !env?.SUPABASE_URL || !env?.SUPABASE_SERVICE_ROLE_KEY || !env?.SUPABASE_BUCKET) return createConfiguredWorker()(request, env, ctx);
    const sql = neon(env.DATABASE_URL);
    const metadata = new NeonMetadataStore({ sql });
    const objects = new SupabaseStorage({ url: env.SUPABASE_URL, storageUrl: env.SUPABASE_STORAGE_URL, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY, bucket: env.SUPABASE_BUCKET });
    return createConfiguredWorker({ metadata, objects, publicOrigin: env.PUBLIC_ORIGIN || new URL(request.url).origin })(request, env, ctx);
  }
};
