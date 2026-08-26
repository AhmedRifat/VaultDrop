# Free/low-cost infrastructure memo for file-sharing MVP

**Date checked:** 2026-08-26  
**Scope:** PostgreSQL plus encrypted object storage. Research only; no deployment approval.

## Executive recommendation

Use **Neon Free for PostgreSQL + Cloudflare R2 Standard for blobs**, with application metadata (owner, object key, size, checksum, expiry, and deletion state) in Postgres. Generate short-lived R2 presigned URLs server-side so browsers upload/download directly; never put storage credentials in the browser. Configure lifecycle expiry for abandoned multipart uploads and MVP-retention objects, and enforce application-level authorization before issuing URLs.

R2 is the best default for a file-sharing MVP because its current free allowance is 10 GB-month, 1M Class A operations, 10M Class B operations, and free Internet egress. Neon keeps database and blob costs/limits independent and scales idle compute to zero. Choose Supabase instead if the team values one integrated platform and managed auth/storage over avoiding project pausing and shared bandwidth limits.

## Comparison

| Service | Free/low-cost allowance and limits | Pausing / overage | DB vs blob separation | Egress | Browser and multipart upload | Deletion / lifecycle | Region and provider considerations |
|---|---|---|---|---|---|---|---|
| **Neon** | PostgreSQL only. Current Free pricing page: 100 projects; 100 CU-hours/month per project; 0.5 GB storage/project; up to 2 CU. Public network transfer is shown as 5 GB included. | Compute scales to zero after 5 minutes idle on Free; first query wakes it. Free quotas are hard plan limits rather than a production SLA; paid usage is metered. | Strong separation: store file bytes elsewhere and only keep metadata/keys in Postgres. | 5 GB included on Free; paid network pricing/allowance must be rechecked before serving files through the database. | Not an object store; no browser blob-upload protocol. | Database retention/time-travel is not a file-retention policy. Delete blob first/transactionally mark metadata, then remove DB row. | Select a supported region at project creation and verify availability for the organization; Neon’s region API is authoritative. Confirm data residency and latency for Bangladesh users before committing. |
| **Supabase** | Integrated Postgres + Storage. Free: 500 MB database/project, 1 GB file storage, 5 GB uncached egress + 5 GB cached egress, 50 MB max file upload, 2 active projects. | Free projects pause after about 7 days of low database activity; restore is manual/automatic from the dashboard flow. Free has no automatic backups/PITR. Paid Pro starts at $25/month and includes 100 GB storage and 250 GB each cached/uncached egress. | Integrated but still logically separate: Postgres stores metadata; Storage stores objects. This is simpler operationally but couples quota, billing, and platform choice. | Free bandwidth is shared across cached and uncached paths (5 GB each per current pricing/docs). | Storage APIs and signed URLs support client-side upload/download; 50 MB free upload cap is restrictive for a sharing product. Multipart/resumable behavior should be validated against the selected SDK/path before promising large files. | Storage policies and object deletion APIs are available; add application cleanup for orphaned objects. No free automatic DB backups. | Project region is chosen from Supabase’s supported regions. Verify nearest acceptable region, cross-region latency, and whether the selected region meets the product’s privacy/residency needs. |
| **Cloudflare R2** | Object storage only. Standard free tier: 10 GB-month storage, 1M Class A requests, 10M Class B requests per month. Standard storage is $0.015/GB-month after free tier; Class A $4.50/million and Class B $0.36/million. | No database-style pausing. Usage is billed; free tier is monthly. Infrequent Access has retrieval fees and a 30-day minimum, so use Standard for active sharing. | Excellent separation: pair with Neon or another Postgres. | Internet egress is free, including S3 API, Workers API, and `r2.dev`; other metered Cloudflare services can still charge. | S3-compatible. Presigned GET/PUT/HEAD/DELETE URLs are supported, expiry 1 second–7 days. Multipart upload is supported; each upload-part/complete operation consumes Class A quota. Browser CORS must be configured. | Lifecycle configuration is supported; `DeleteObject`, `DeleteBucket`, and `AbortMultipartUpload` are free operations. Use lifecycle rules for incomplete multipart uploads and expiry prefixes. | R2 storage location is provider-controlled by jurisdiction/location-hint choices; confirm current location availability and data-residency requirements. Cloudflare account, Workers, DNS, and egress-free path create some provider coupling. |
| **Backblaze B2** | Object storage only. First 10 GB storage free; free egress up to 3x average monthly stored data; Class A/B/C transactions are free for pay-as-you-go, Class D first 2,500/day free then $0.004/10,000. Published storage price is $6.95/TB/30-day (verify billing-region calculator at signup). | No automatic pausing. Egress above 3x average storage is $0.01/GB, except qualifying CDN/compute partners with unlimited free egress. No minimum file size or storage duration fees. | Excellent separation: pair with Neon. | Predictable for low-volume MVP downloads; less attractive than R2 for high download volume unless served through a qualifying partner. | S3-compatible presigned upload/download URLs and multipart APIs are supported. Important limitation: S3-compatible browser-based presigned **POST** uploads are not supported; use presigned PUT/multipart instead. | Versioned buckets retain old versions after a simple delete. Lifecycle rules can hide current versions, delete noncurrent versions, and abort incomplete multipart uploads; rules apply on a daily cycle. | Choose a B2 region/endpoint (for example `s3.us-east-005.backblazeb2.com`) and check latency/residency. B2 S3 compatibility has limitations (notably ACLs, object tagging, and browser POST), so test the exact SDK flow. |

## Encryption and separation

R2 and B2 provide server-side encryption in transit/at rest; B2 documents provider-managed SSE-B2 and customer-managed SSE-C. For an MVP, use private buckets, TLS, least-privilege keys, short-lived signed URLs, and application authorization. If the threat model requires the provider to be unable to decrypt files, add client-side envelope encryption; that changes preview, virus scanning, recovery, and key-management requirements and is a founder-level product decision.

The database should not contain file bytes. Store an immutable object key plus content type, byte length, checksum, uploader, visibility, and retention/deletion timestamps. Treat object deletion as eventually consistent/repairable: mark the database record deleted, enqueue/remove the object, and run a periodic orphan reconciliation job.

## Recommended MVP shape

1. **Neon Free:** accounts, sharing permissions, file metadata, upload sessions, expiry state.
2. **Cloudflare R2 Standard:** private encrypted-at-rest objects; server issues presigned PUT URLs (multipart for large files) and short-lived GET URLs.
3. **Lifecycle:** abort incomplete multipart uploads after a short window; expire temporary objects and deleted-file prefixes; retain explicit metadata until deletion is confirmed.
4. **Guardrails:** monitor database storage/CU-hours, R2 storage/operation counts, object-size limits, and egress-free assumptions. Set provider billing alerts before any paid account is connected.

## Exact founder decisions required

- **Residency:** Which country/region is acceptable for database and file bytes? Is Bangladesh-only placement required, or is a nearby supported region acceptable?
- **Maximum file size:** What is the MVP hard limit? Supabase Free’s 50 MB cap may rule it out; R2/B2 multipart is preferable for larger files.
- **Retention:** How many days after upload, deletion, or link expiry should objects be permanently removed? Are legal holds or recovery windows required?
- **Confidentiality:** Is provider-managed encryption sufficient, or must files be client-side encrypted so storage providers cannot decrypt them?
- **Public delivery:** Must downloads be direct from object storage/CDN, or must every byte pass through the application? This determines whether R2’s free egress is realizable.
- **Billing tolerance:** May the MVP attach a payment method and incur capped overages, or must it hard-stop at free quotas?
- **Availability:** Is free-tier pausing acceptable for an idle demo, or must the database remain continuously available (paid Supabase/Neon or another paid Postgres plan)?
- **Operational ownership:** Who owns provider accounts, billing alerts, key rotation, backups, and restore testing?

## Official sources (checked 2026-08-26)

- Neon pricing: https://neon.com/pricing
- Neon scale-to-zero: https://neon.com/docs/introduction/scale-to-zero
- Neon supported-region API: https://api-docs.neon.tech/reference/getactiveregions
- Supabase pricing: https://supabase.com/pricing
- Supabase free-project pausing: https://supabase.com/docs/guides/platform/free-project-pausing
- Supabase Storage pricing/bandwidth: https://supabase.com/docs/guides/storage/pricing and https://supabase.com/docs/guides/storage/serving/bandwidth
- Cloudflare R2 pricing: https://developers.cloudflare.com/r2/pricing/
- Cloudflare R2 presigned URLs: https://developers.cloudflare.com/r2/api/s3/presigned-urls/
- Backblaze B2 pricing: https://www.backblaze.com/cloud-storage/pricing
- Backblaze transaction pricing: https://www.backblaze.com/cloud-storage/transaction-pricing
- Backblaze S3-compatible API and presigned URL limitations: https://www.backblaze.com/docs/cloud-storage-s3-compatible-api
- Backblaze S3 lifecycle configuration: https://www.backblaze.com/apidocs/s3-put-lifecycle-configuration
- Backblaze lifecycle rules and version deletion: https://www.backblaze.com/docs/en/cloud-storage-lifecycle-rules

**Price caveat:** Provider free tiers, regions, quotas, and billing policies can change. Re-verify the linked pages immediately before creating production resources or adding a payment method.
