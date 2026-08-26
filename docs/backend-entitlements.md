# Backend entitlements and retention policy

Status: proposed MVP policy, version `entitlements.v1` (2026-08-26). Values below are product-policy proposals, not founder-approved pricing or quota commitments. The server is the authority; clients may display these values but must never grant access based on client state.

## Versioned entitlement matrix

All byte limits are decimal bytes. “Daily” means a UTC calendar day; “rolling” means the preceding 30×24 hours. A share is counted when the upload is finalized, not when an upload attempt starts.

| Entitlement | Anonymous | Free registered | Premium |
|---|---:|---:|---:|
| Maximum file size | 500 MB | 2 GB | 25 GB |
| Maximum files per share | 10 | 50 | 200 |
| Maximum total share size | 500 MB | 2 GB | 25 GB |
| Upload bytes/day | 1 GB | 5 GB | 100 GB fair-use |
| Upload bytes/rolling 30 days | 5 GB | 50 GB | 1 TB fair-use |
| New shares/day | 2 | 10 | 100 fair-use |
| Active shares | 2 | 10 | 100 fair-use |
| Share expiry | 24 hours, fixed | 1–7 days (default 3) | 1–30 days (default 7) |
| Ads | Required, non-personalized | Required, non-personalized | None |
| Download password | Optional | Optional | Optional |
| Link revocation | Yes, owner/session scoped | Yes | Yes |

“Fair-use” is still a hard server ceiling in v1; it means support may review sustained abuse, not that the ceiling is unlimited. A share cannot be created if any file, aggregate, daily, rolling, or active-share constraint would be exceeded. Anonymous usage is keyed by a privacy-preserving abuse-control subject (for example, rate-limit token plus coarse network/device signals), not by an unbounded IP-only identity.

Premium benefits proposed: higher limits above, no ads, 30-day selectable expiry, priority upload/download queue, and support entitlement. Premium does not bypass malware scanning, abuse controls, encryption requirements, or legal deletion.

## Readable slugs and share lifecycle

Use an opaque, non-sequential `share_slug` of 12–16 URL-safe characters (Crockford Base32 or equivalent), unique under a case-insensitive index. Normalize input to lowercase, reject ambiguous or reserved words, and never derive a slug from filename, email, or plaintext content. The decryption key must not be placed in the HTTP path; use a URL fragment or separate passphrase flow.

At expiry, the share becomes unavailable immediately, download authorization fails, and deletion is queued. A short operational grace period (proposed: 24 hours) may retain ciphertext for retry/audit, but must not be user-accessible. After the grace period, delete blob objects and then metadata/tokens; keep only minimal non-content audit records for the legal retention period. Owner revocation follows the same path immediately.

## Retention and deletion rules

- Store encrypted file blobs in an object-storage provider; never store file blobs in PostgreSQL.
- Keep active-share ciphertext until expiry/revocation plus the proposed 24-hour deletion grace period.
- Abandoned, incomplete multipart uploads: abort after 24 hours; do not count toward active shares after timeout.
- Failed uploads and rejected malware/abuse objects: purge within 24 hours.
- Account deletion: revoke all shares immediately; purge objects and personal metadata within 30 days, subject to legal holds.
- Billing records, entitlement changes, deletion events, and abuse decisions may be retained for 7 years where required; they must exclude plaintext content and decryption keys.
- Deletion jobs are idempotent, retryable, and observable; a blob is not considered deleted until provider confirmation is recorded.

## PostgreSQL entities and policy fields

`entitlement_policies`: `policy_version` (PK), `tier`, `max_file_bytes`, `max_share_bytes`, `max_files_per_share`, `daily_bytes`, `rolling_bytes`, `rolling_window_seconds`, `daily_share_count`, `active_share_limit`, `min_expiry_seconds`, `max_expiry_seconds`, `default_expiry_seconds`, `ads_mode`, `benefits_jsonb`, `effective_at`, `retired_at`.

`accounts`: `id`, `tier`, `entitlement_policy_version`, `status`, `created_at`, `deleted_at`.

`shares`: `id`, `share_slug`, `owner_account_id` nullable, `abuse_subject_id` nullable, `policy_version`, `status` (`uploading|active|revoked|expired|deleting|deleted`), `total_bytes`, `file_count`, `expires_at`, `created_at`, `revoked_at`, `deleted_at`, `storage_delete_confirmed_at`.

`share_files`: `id`, `share_id`, `storage_object_key`, `size_bytes`, `ciphertext_digest`, `scan_status`, `created_at`, `deleted_at`.

`usage_buckets`: `subject_id`, `bucket_kind` (`day|rolling`), `bucket_start`, `bytes_committed`, `shares_committed`, with a uniqueness constraint on subject/kind/start. Active-share count is derived transactionally from non-terminal shares or maintained with a checked counter.

`entitlement_events`: immutable `id`, subject/account, policy version, event type, deltas, request id, created_at. Do not persist keys or plaintext metadata.

## Server-enforcement rules

1. Resolve authenticated tier and policy version server-side on every create/upload/download/revoke request.
2. Reserve quota atomically before accepting bytes; use a transaction/advisory lock or serializable retry to prevent concurrent oversubscription. Release reservations on cancellation and convert them to committed usage only on finalized upload.
3. Enforce limits while streaming, and reject before persistence when declared size exceeds a limit; never trust client-provided totals.
4. Require an active, unexpired, non-revoked share and authorized download token for every download. Re-check expiry and status at stream start.
5. Apply ad mode from the server response/policy; premium ads are forbidden even if a stale client claims premium.
6. Policy changes are additive/versioned. Existing shares retain their recorded policy version and expiry; new operations use the current effective policy unless a migration is explicitly approved.
7. Return stable machine-readable errors (`FILE_TOO_LARGE`, `SHARE_TOO_LARGE`, `DAILY_QUOTA_EXCEEDED`, `ROLLING_QUOTA_EXCEEDED`, `ACTIVE_SHARE_LIMIT`, `SHARE_LIMIT`, `SHARE_EXPIRED`) without revealing other users’ quota state.
8. Enforce authorization, malware scanning, content-type validation, object-key isolation, audit logging, and deletion retries independently of entitlement checks.

## Acceptance tests

- Each tier accepts a share at its exact proposed boundary and rejects one byte over the file/share limit.
- File-count, daily byte, rolling 30-day byte, daily share, and active-share limits reject the first over-limit transaction, including concurrent requests.
- Finalization commits usage exactly once; retrying finalization does not double count; cancellation releases reservation.
- Anonymous subjects cannot evade limits by omitting account identity; separate accounts cannot read or mutate one another’s usage.
- Free expiry accepts 1–7 days and rejects values outside the range; premium accepts 1–30; anonymous rejects custom expiry.
- Expired and revoked shares deny new downloads immediately; deletion worker removes every object and records provider confirmation; retries are idempotent.
- Slugs are unique, lowercase-normalized, non-sequential, reject reserved/ambiguous values, and contain no sensitive input.
- Existing shares keep their policy version after a policy change; new shares use the effective version.
- Anonymous/free responses indicate ads; premium responses never indicate an ad placement.
- PostgreSQL contains metadata only; integration test verifies ciphertext objects are addressed in object storage and keys are absent from URL paths, logs, and database rows.
- Account deletion revokes access immediately and schedules required purge; legal-hold records prevent prohibited deletion while remaining inaccessible to users.

## Founder decisions required before implementation

The following are intentionally isolated approval decisions: exact free-tier expiry/default and quota values (including whether the proposed 3-day default is acceptable); Premium price (research note proposes `$2.99/month`) and region-rounded equivalents; regional currencies, taxes, refunds, and billing provider; storage provider/region, egress budget, and its deletion/retention guarantees. Until approved, `entitlements.v1` is a design proposal and must not be presented as a launch promise.

## Research basis

The issue research notes compare WeTransfer Free (3 GB transfer; rolling usage and short expiry), TransferNow Free (5 GB; 7-day availability), and SwissTransfer (50 GB; 30 days). These products support using explicit, versioned defaults while keeping final values subject to founder approval. Source links: [WeTransfer plan limits](https://wetransfer.com/help-center/subscriptions/plan-limits), [WeTransfer file-size guidance](https://wetransfer.com/resources/free-file-transfer/wetransfer-file-size-limit), [TransferNow pricing](https://www.transfernow.net/en/prices), [SwissTransfer](https://www.swisstransfer.com/en).
