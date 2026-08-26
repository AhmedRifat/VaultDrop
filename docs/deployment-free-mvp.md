# Free MVP deployment baseline and runbook

**Status:** verified static frontend baseline; issue `9e5.4` defines Supabase Storage as the active API object-store path. R2 is optional legacy/future adapter only.

## Topology

```text
Browser (HTTPS, AES-GCM in browser; key remains after #)
  -> Cloudflare Pages (product/dist, preview + production)
  -> Worker/Pages Function API (future adapter; short-lived signed URLs)
       -> Neon Free PostgreSQL (metadata only)
       -> private Supabase Storage bucket (ciphertext only)
```

The current `product/backend/http-api.mjs` is a Node `http.Server`, and the current stores are in-memory/local. It cannot be placed in a Worker without changing its runtime and persistence model. `R2ObjectStore` is an interface only; it does not yet implement an S3/R2 presigner or multipart lifecycle. Do not deploy the current API as a production Worker. The safe deliverable is the static Pages baseline and provider-neutral contracts below.

## Optional legacy R2 Worker API boundary (Backend issue 9e5.1)

`product/backend/worker.mjs` exports a Cloudflare-compatible `fetch` handler for the optional legacy R2 adapter. It is not the active `9e5.4` path. If that adapter is intentionally selected in a future change, configure it with an injected Neon serverless `sql` function and private R2 binding through `createConfiguredWorker({ sql, bucket, publicOrigin })`:

- R2 binding `R2`: private production bucket; do not expose its credentials.
- Secret `DATABASE_URL` for the Neon serverless SQL client, or the platform's equivalent Neon connection secret used to construct the injected parameterized `sql` function.
- Variable `ALLOWED_ORIGINS`: comma-separated exact HTTPS origins; no wildcard in production.
- Variable `PUBLIC_ORIGIN`: canonical API/web origin used for returned share links.
- Optional `R2_PREFIX`: environment-specific object namespace such as `vaultdrop/preview/` or `vaultdrop/prod/`.

The Worker-mediated path does not require R2 access keys. If a future presigning implementation is selected instead, keep `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` in Cloudflare secret storage only; never add them to `VITE_*`, source, logs, URLs, or database rows. Missing `R2` or Neon configuration returns degraded `/healthz` and rejects API writes with `PROVIDER_NOT_CONFIGURED`.

Provider-compatible tests currently use redacted local adapters and a fake parameter-capture SQL function. For the active path, run the same routes against disposable Neon/Supabase resources and verify private-bucket access, opaque part cleanup, expiry deletion, CORS, and rollback. No provider credentials or connection string are present in this repository.

### API Worker deployment wiring and one-time setup

`product/backend/worker-entry.mjs` is the separate API Worker entry and imports `@neondatabase/serverless`; `wrangler.toml` remains the static Pages configuration. For the active Supabase path, replace only the clearly marked non-secret placeholders in `wrangler.api.toml`, set the two secrets with Wrangler, then run:

```text
npx wrangler secret put DATABASE_URL --config wrangler.api.toml
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config wrangler.api.toml
npx wrangler deploy --config wrangler.api.toml
```

Set these non-secret variables in `wrangler.api.toml` to real values before deployment: `SUPABASE_URL` (`https://<project-ref>.supabase.co`), `SUPABASE_BUCKET` (the exact private bucket name), `ALLOWED_ORIGINS` (comma-separated exact HTTPS frontend origins, no wildcard), and `PUBLIC_ORIGIN` (the canonical HTTPS API origin used in share links). Keep `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` only in Wrangler's Worker secret store. Do not put credentials in `VITE_*` variables, source, logs, URLs, or database rows.

No R2 bucket, R2 binding, R2 access key, or R2 secret is required by the active `worker-entry.mjs` path. The legacy R2 section above is optional future-adapter reference only and must not be run for issue `9e5.4`. `npx wrangler deploy --config wrangler.api.toml --dry-run` is a configuration/build check only; real provider health and smoke verification remains blocked until founder-owned Neon/Supabase resources are configured.

### Supabase Storage Free deployment for 9e5.4 (active)

The active production storage path is now Supabase Storage; R2 remains an optional adapter. Use a private bucket and configure only Worker-side values:

```text
npx wrangler secret put DATABASE_URL --config wrangler.api.toml
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY --config wrangler.api.toml
npx wrangler deploy --config wrangler.api.toml
```

Before deploy, replace `SUPABASE_URL`, `SUPABASE_BUCKET`, `ALLOWED_ORIGINS`, and `PUBLIC_ORIGIN` placeholders in `wrangler.api.toml`. Set `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` with `wrangler secret put --config wrangler.api.toml`; neither is a `[vars]` value. `SUPABASE_SERVICE_ROLE_KEY` is a Worker secret and must never be sent to the browser, included in frontend variables, logged, or returned by an API route. The adapter stores each ciphertext part beneath an opaque server key and exposes only API-mediated `/api/shares/:slug/download?part=N` URLs.

Supabase Free's 50 MB upload ceiling is enforced conservatively as a 48,000,000-byte ciphertext ceiling, leaving 2 MB for encryption/provider overhead. Anonymous, free, and premium policies all use this provider-compatible ceiling; clients must not advertise larger uploads. Real Supabase/Neon provider verification remains pending until founder-owned resources are configured.

## What is verified

From a fresh checkout:

```powershell
cd product
npm ci
npm run build
npm test
```

Deploy the resulting `product/dist` to Cloudflare Pages with the dashboard or `npx wrangler pages deploy product/dist --project-name vaultdrop-pages`. The repository root now exposes a safe static build bridge in `package.json` and `wrangler.toml`; it installs from `product/package-lock.json` and emits only `product/dist`. Set `VITE_DEPLOY_ENV=preview` for branch previews. Production must use a separate Pages environment and custom HTTPS domain. `_headers` supplies baseline browser security headers and `_redirects` supports the SPA routes.

### Cloudflare Pages Git settings

Use one of these equivalent configurations; do not combine them:

**Recommended, repository-root configuration**

- Root directory: `/` (blank in the dashboard)
- Build command: `npm run build`
- Build output directory: `product/dist`
- Environment variable: `NODE_VERSION=20`
- Preview and production: set `VITE_DEPLOY_ENV` separately; keep API secrets out of Pages build variables

**Alternative, product-directory configuration**

- Root directory: `product`
- Build command: `npm run build`
- Build output directory: `dist`
- Environment variable: `NODE_VERSION=20`

If the dashboard still uses the repository root with `npm run build` but output `dist`, or uses `product` as root while outputting `product/dist`, the build can succeed yet Pages publish the wrong directory or fail with a missing output directory. The root configuration is the intended Git integration default for this monorepo.

### Correction for the Cloudflare log

Cloudflare's `bun install` step is not the failure. The failure occurs when a Pages project is followed by `npx wrangler deploy`: that command is the Worker deployment flow and expects a Worker entrypoint or Worker assets. This repository intentionally has neither, because the current API is a blocked Node server and must not be deployed as a Worker.

For the current Pages Git project, use exactly:

- Root directory: blank (`/`)
- Build command: `npm run build`
- Build output directory: `product/dist`
- Do not add `npx wrangler deploy` as a post-build or deploy command.

If a UI or manual workflow requires a deploy command, use only:

```text
npx wrangler pages deploy product/dist --project-name vaultdrop-pages
```

Never substitute `npx wrangler deploy`. The `pages_build_output_dir = "product/dist"` setting in `wrangler.toml` identifies the static Pages output directory; it is not a Worker entrypoint and does not create or configure an API Worker. No repository config change beyond the existing static build bridge is needed for this log; correct the Cloudflare project command/settings instead.

The current product deliberately uses `createLocalPreviewTransport()` by default. Keep it for previews until the Worker adapter passes the API smoke test; never point production at the local transport.

## Required production adapter contract

Implement the existing `UploadService` boundary with Worker-compatible adapters:

- Neon: parameterized SQL adapter for `shares`, `share_files`, `upload_sessions`, and entitlement policy tables. Store no plaintext, URL-fragment key, or raw request body.
- R2: private bucket adapter for multipart create/upload/complete, short-lived presigned PUT/GET, delete, abort incomplete multipart uploads, and a daily expiry/orphan reconciliation job.
- API: `GET /healthz`, CORS allow-list from server configuration, bounded JSON/body sizes, rate limits, and generic errors. Do not log request bodies, URLs containing fragments, signed URLs, keys, or plaintext.
- Authorization: only the server can issue signed object URLs after checking share status/expiry; the browser key is never sent to the API.

The first Worker implementation must include an integration test against disposable provider resources or a documented local-compatible emulator. Until then, production API deployment is a blocker, not a claim.

## Environment and secrets

Pages build variables: `VITE_DEPLOY_ENV` and, only after the adapter is ready, a public `VITE_API_BASE_URL`. These are not secrets. For active `9e5.4`, store exactly `DATABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` as Worker secrets; keep `SUPABASE_URL`, `SUPABASE_BUCKET`, `ALLOWED_ORIGINS`, and `PUBLIC_ORIGIN` as reviewed non-secret Worker variables. No R2 secret or binding is used on this path. If the optional legacy R2 adapter is selected in a future issue, its `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` must remain in Cloudflare secret storage only. Never commit provider credentials or place them in `VITE_*` variables.

Use separate preview and production databases/buckets or prefixes, keys, allowed origins, and custom domains. Confirm that production build output contains no `#`-fragment key or secret by scanning generated assets.

## Free-tier guardrails

Use Standard R2, private bucket, and a hard app quota below provider limits: anonymous 500 MB/file and 1 GB/day; free 2 GB/file and 5 GB/day as defined in `product/backend/entitlements.mjs`. Keep a visible operations dashboard and configure billing alerts before attaching a payment method. R2's published free allowance is 10 GB-month storage, 1M Class A, and 10M Class B operations; Neon Free has finite compute/storage/network quotas and scales idle compute to zero. Recheck provider pricing and regional availability before launch; free tiers are not an availability or cost guarantee.

## Expiry and cleanup

Anonymous shares expire in 24 hours; free shares in 7 days. On expiry: mark metadata `deleting`, delete the R2 object, record provider confirmation, then mark metadata `deleted`. Run reconciliation at least daily for expired metadata, orphan objects, failed multipart uploads, and rows stuck in `deleting`. Configure R2 lifecycle rules to abort incomplete multipart uploads and delete temporary/expired prefixes as a backstop. Cleanup must be idempotent and never delete records without an expiry/deletion state check.

## Smoke test and rollback

Preview smoke test: open the Pages preview over HTTPS; verify SPA routes; `GET <api>/healthz` returns `{ "status": "ok" }`; create a small encrypted upload; verify only ciphertext crosses the network; finalize; confirm the returned share URL has its key only after `#`; confirm API logs contain neither key nor plaintext; advance a test clock or use a disposable record and verify cleanup.

Production release: deploy Pages preview first, run the smoke test, then promote the immutable build to production. Keep the previous Pages deployment ID and Worker version. Roll back by promoting the previous Pages deployment and Worker version, then disable the new API route if metadata migrations are incompatible. Never roll back by deleting the database or R2 bucket. Take a Neon logical backup/export before schema changes and test restore procedures separately; Neon Free backup/PITR guarantees must not be assumed.

## Current blocker / handoff

`product/backend/http-api.mjs` is suitable for local contract tests only. A Backend owner must implement the Worker-compatible Neon/R2 adapter and test signed upload/download plus cleanup before this issue can be closed as production-ready. No provider credentials or production URL are present in this repository.
