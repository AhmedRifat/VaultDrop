# Authentication and identity contract

Status: provider-neutral design, `auth.v1` (2026-08-26). This is not a production-auth implementation. The identity provider, deployment region, email delivery, and billing provider require founder approval before integration.

## Identity model

Every request has one server-resolved subject. An anonymous subject is a randomly generated opaque identifier bound to a server-issued session; it has no email, password, or durable account claim. A registered account has a stable `account_id`, verified-or-unverified email state, and tier `free` or `premium`. Anonymous work may be claimed by an authenticated account only through an explicit, authenticated claim flow.

The server owns authorization. A client-provided tier, account ID, entitlement, quota, or session claim is never trusted. Anonymous subjects receive only the proposed anonymous row in `entitlements.v1`; account requests use the account's current entitlement policy. Premium status is an entitlement lookup, not an identity attribute supplied by the client.

## Session and cookie contract

Use opaque, cryptographically random, single-purpose session tokens. Store only a keyed hash of each token server-side, with `subject_id`, `account_id` nullable, `created_at`, `last_seen_at`, `expires_at`, `rotated_at`, `revoked_at`, and a bounded device/session label. Never put tokens in URLs, logs, analytics, filenames, or PostgreSQL plaintext.

Issue an anonymous session on first eligible request and rotate its token on login, registration, account claim, privilege change, and suspicious risk events. Rotation is an atomic invalidate-and-issue operation; tolerate one narrowly bounded replay only if explicitly implemented, otherwise reject the old token. Revoke sessions on logout, password change/reset, account disablement, and account deletion. Use short idle and absolute lifetimes, both configurable by policy.

The browser cookie is `HttpOnly; Secure; SameSite=Lax` (use `Strict` where the product flow permits), host-only, and scoped to the minimum application path. Do not expose the session cookie to JavaScript. State-changing browser requests require a CSRF token in a custom header, validated against the session and origin/fetch metadata; reject unexpected origins. Do not use GET for mutations. Non-browser API clients must send the session token through the documented secure transport and still satisfy origin/CSRF policy where applicable.

## Account operations

`POST /v1/auth/anonymous` — create or refresh an anonymous session; return a non-sensitive subject reference and expiry.

`POST /v1/auth/register` — accept email/password only after provider decision; create a free account, verify email according to the selected provider, rotate the session, and return the account summary. Do not reveal whether an email already exists.

`POST /v1/auth/login` — authenticate through the selected provider/application adapter; use generic failure responses and rotate the session on success.

`POST /v1/auth/logout` — revoke the current session.

`GET /v1/auth/me` — return server-resolved account tier, policy version, and session expiry; never return secrets, password hashes, provider tokens, or decryption keys.

`POST /v1/auth/claim-anonymous` — authenticated account explicitly adopts eligible anonymous shares/usage under a transactional, idempotent policy. Return conflicts without exposing another subject.

`POST /v1/auth/password-reset/request` and `POST /v1/auth/password-reset/confirm` — optional application-auth adapter endpoints only. They must not claim delivery or recovery until an email provider, identity provider, region, expiry, replay protection, and abuse policy are approved.

## Password reset limitations

Password reset is not complete in this contract: no provider, email sender, region, recovery factors, or support override is selected. If implemented later, use single-use hashed reset tokens with short expiry, generic request responses, session revocation after completion, password-hash work-factor policy, and rate limits. Never email passwords, place reset tokens in logs, or permit reset to disclose account existence. Anonymous sessions cannot be converted through password reset.

## Quota, premium, and key ownership

Quota belongs to the resolved subject: anonymous usage to its abuse-controlled subject, account usage to `account_id`. Claiming anonymous work must merge or preserve usage atomically according to the approved entitlement policy and may not reset limits. Reservation, finalization, cancellation, and concurrent enforcement follow `backend-entitlements.md`; usage is counted server-side.

For each authorized operation, the server reads the account tier and effective `entitlement_policy_version` from PostgreSQL or a validated server cache. Premium entitlement comes from a server-side subscription/entitlement adapter and stored entitlement events with effective and expiry times; client claims and stale UI state are ignored. Premium never bypasses abuse controls, malware scanning, expiry, or deletion.

The client performs encryption/decryption and retains the decryption key (for example in a URL fragment or separately shared passphrase). The server stores and serves ciphertext only. Keys must not be sent to auth endpoints, stored in sessions, cookies, PostgreSQL, object metadata, telemetry, support exports, or logs; auth success must never grant key access.

## PostgreSQL contract

`accounts`: `id` (UUID PK), `email_ciphertext` or provider subject reference as approved, `email_lookup_hash` (unique), `email_verified_at`, `status`, `tier`, `entitlement_policy_version`, `created_at`, `updated_at`, `deleted_at`.

`auth_sessions`: `id`, `token_hash` (unique), `subject_id`, `account_id` nullable, `csrf_secret_hash`, `created_at`, `last_seen_at`, `expires_at`, `rotated_at`, `revoked_at`, `revoke_reason`, `last_ip_prefix`, `user_agent_hash`.

`anonymous_subjects`: `id`, `session_binding_version`, `abuse_subject_id`, `created_at`, `last_seen_at`, `expires_at`, `claimed_by_account_id` nullable, `claimed_at`.

`password_credentials` (only if application auth is approved): `account_id` PK, `password_hash`, `hash_algorithm`, `changed_at`; never store plaintext or reversible passwords.

`password_reset_tokens` (only if approved): `id`, `account_id`, `token_hash` unique, `created_at`, `expires_at`, `used_at`, `request_id`.

`entitlement_events`: append-only `id`, `account_id`, provider reference, event type, tier, effective/expiry timestamps, policy version, request ID, and created time. No keys or plaintext content. Existing `shares.owner_account_id`, `abuse_subject_id`, and `usage_buckets` remain the ownership and quota links described by the entitlement contract.

## Abuse and rate-limit hooks

Expose adapter hooks before and after anonymous issuance, registration, login, reset request, claim, upload authorization, and download authorization: `risk_score`, `rate_limit_subject`, `challenge_required`, `audit_event`, and `deny_reason`. Use privacy-minimized coarse network/device signals, never IP as the sole durable identity, and avoid account enumeration. Rate limits must be keyed separately for IP prefix, abuse subject, account, credential, and endpoint; apply exponential backoff and alerting without logging secrets.

## Threat cases and required responses

- Session theft/fixation: rotate on authentication and privilege change; hash tokens; revoke and alert on replay.
- CSRF/cross-site login: SameSite cookies, origin checks, custom-header CSRF token, and no mutation by GET.
- Enumeration: generic register/login/reset responses and timing-conscious handling.
- Credential stuffing/reset abuse: per-subject and per-endpoint throttling, backoff, challenge hook, and audit trail.
- Anonymous quota evasion: bind sessions to abuse subjects, enforce atomically, and do not reset usage at claim.
- Broken object authorization: re-check owner/authorized share status for every mutation/download; never authorize from client IDs.
- Key disclosure: reject key-shaped auth input and scrub logs/telemetry; automated tests assert keys are absent from responses and persistence.
- Provider compromise/webhook forgery: verify signed adapter events, idempotency keys, replay windows, and least-privilege credentials.

## Acceptance tests

- A new anonymous session has an opaque random subject, secure cookie attributes, expiry, hashed token storage, and no account or key.
- Login, registration, claim, password change/reset, and privilege change rotate and invalidate the previous session; logout revokes it.
- CSRF, bad origin, missing custom header, expired, revoked, and replayed sessions are rejected for mutations.
- Registration/login/reset do not reveal whether an email exists; reset is unavailable or explicitly adapter-blocked until provider, region, and delivery policy are approved.
- Free and premium account responses are derived from server entitlement lookup; client tier tampering cannot alter quota or ads.
- Anonymous quota is enforced concurrently, claim is idempotent, and claim cannot reset usage or adopt another subject's shares.
- Account/share authorization prevents cross-account reads and mutations, including after logout, deletion, expiry, or revocation.
- Database rows, cookies, URLs, logs, telemetry, provider payloads, and API responses contain no decryption keys, plaintext passwords, or provider access tokens.
- Rate-limit/risk hooks execute for the listed auth and share operations and produce stable non-sensitive audit events.
- PostgreSQL integration verifies the stated columns, uniqueness constraints, token hashing, event immutability, and no blob/key persistence.

## Blocker and implementation boundary

Before implementation or production claim, the founder must select the identity provider (or approve application auth), deployment region, email/recovery provider, and billing/entitlement integration. Until then this document is the provider-neutral contract and acceptance boundary; authentication is not production-complete.
