# Zero-knowledge encryption threat model

**Status: security design and verification gate — not an approval.** This document defines the conditions under which the product may make a zero-knowledge claim. It does not approve that claim before the founder decisions and tests below are complete.

## Security objective and scope

The storage/database operator, CDN, hosting provider, and an operator with read access to application records must be unable to decrypt file contents or obtain a usable file key from the service. The browser is the cryptographic endpoint. This protects confidentiality against an honest-but-curious server and storage compromise; it does not protect a user's plaintext or keys from a compromised browser, endpoint malware, malicious extensions, or a recipient who is authorized to read the file.

## Encryption and key lifecycle

The browser generates a fresh, uniformly random AES-256-GCM key for every file using `crypto.getRandomValues`/Web Crypto. It encrypts the file locally with a fresh, unique 96-bit nonce per encryption and authenticated additional data (AAD) that binds the ciphertext to the file/share identifier and intended version. The server receives ciphertext, nonce, AAD/version parameters, and non-secret metadata only. GCM authentication failure must reveal no plaintext.

The raw file key is never sent in the URL path, query string, request body, logs, analytics events, error reports, or database. The default share link carries the key (or a key-wrapping token) only in the URL fragment, after `#`. Fragments are processed by the browser and are not included in HTTP requests, `Referer` headers, or ordinary server access logs; client-side code must avoid copying the fragment into telemetry, history-sync integrations, or third-party requests. The reader should consume it in memory and may replace the visible URL after loading, subject to the founder's link-recovery decision.

If a wrapped-link design is chosen, the fragment contains an encoded key-encryption key (KEK) or a self-contained wrapped file key, with an explicit version, algorithm, nonce, and integrity protection. The unwrap key must still be available only to the browser. A server-side wrapper endpoint must not become a decryption oracle and must not receive the unwrapped key.

An optional sender password is processed only in the browser with a memory-hard KDF (for example, Argon2id where supported, otherwise a reviewed Web Crypto-compatible fallback), a random salt, and a declared work factor. It wraps the random file key with an authenticated key-wrapping/encryption operation. The password, derived key, and plaintext file key never reach the server. Password loss means loss of access unless the founder explicitly chooses a separately documented recovery mechanism; any recovery escrow or server-held recovery key is outside strict zero knowledge and must be disclosed.

## Why slug-only lookup cannot decrypt

The readable slug is an opaque locator, not key material. A slug-only request can retrieve ciphertext and public metadata, but cannot derive or reconstruct the random file key. Making slug-only reading work requires storing a recoverable key or a server-decryptable wrapper, which violates the stated zero-knowledge requirement. Therefore a reader needs the fragment key, the sender password plus the password-wrapped package, or an explicitly non-zero-knowledge recovery path.

## Server-visible data and trust boundaries

The service may see the slug, ciphertext size, content type if supplied, creation/update timestamps, expiry, deletion state, download count, IP/user-agent/account data, rate-limit records, and operational IDs. It may also see a password-verifier artifact only if the founder accepts that tradeoff; it must be a salted, memory-hard, non-reversible verifier or an encrypted wrapper check value, never the password or a value that enables offline plaintext decryption. Password presence, KDF parameters, and salts may leak that a password flow was used.

Database records contain locators, encrypted payload metadata, lifecycle state, and audit/rate-limit data. Object storage contains ciphertext objects addressed by unguessable IDs, never plaintext or a key-bearing filename. Database and object storage are separate boundaries: compromise of either alone must not yield plaintext; compromise of both still must not yield plaintext without the fragment/password. Backups, replicas, thumbnails, previews, search indexes, virus scanners, support exports, logs, caches, and crash reports must be included in this boundary analysis and must not receive plaintext in default private mode.

## Lifecycle, tamper, replay, and link leakage

Expiry is enforced server-side before every download and client-side before decryption. At expiry, reads fail, active download URLs are revoked, and ciphertext plus metadata are deleted from primary stores; retention in backups, replicas, caches, and legal holds must have a documented maximum and purge process. Deletion is not proof of instant erasure.

GCM tag, nonce, AAD, version, and ciphertext must be verified before release of any bytes. Changes to ciphertext, tag, nonce, AAD, algorithm parameters, or object-to-slug binding must be rejected. A captured old ciphertext or response must not be accepted after expiry, deletion, revocation, or version change; use server-side state, one-time/versioned download authorization where promised, and authenticated version binding. Replay resistance is distinct from cryptographic authenticity and must be tested separately.

Links are bearer credentials: anyone obtaining the full fragment can decrypt until expiry/revocation. Slugs alone must be unhelpful, unguessable, rate-limited, and non-enumerable. Do not put keys in paths or queries. Scrub fragments and secrets from referrers, logs, crash reports, analytics, browser-to-third-party navigations, screenshots, and support tooling. Founder must choose whether link display/history is an accepted leakage channel and whether links are revocable or single-use.

## Malware/private mode versus opt-in scanned mode

Default private mode must not send plaintext to the server or a malware/AV scanner; a server-side scanner cannot inspect ciphertext meaningfully. This preserves the confidentiality promise but cannot detect malware in plaintext. An explicitly opt-in scanned mode may decrypt in the browser and upload plaintext or a scanner-readable derivative to a named scanning service. It must show the disclosure, destination, retention, and failure behavior before consent, must not be described as zero knowledge for that transfer, and must not silently downgrade private mode. Scanned artifacts need their own deletion and access controls.

## Founder decisions required before approval

The founder must explicitly decide: (1) fragment key versus password-only versus both; (2) whether visible URL replacement, browser history, and link revocation are acceptable; (3) password recovery semantics, including whether any escrow is allowed; (4) exact metadata and password-verifier disclosures; (5) expiry, deletion, backup-retention, and single-use/replay semantics; (6) private-mode malware limitation and opt-in scanned-mode disclosure; and (7) whether the claim covers only the service operator or also compromised clients, backups, analytics, and subprocessors.

## Verification gates and concrete tests

Do not publish “zero knowledge” until all gates pass in automated browser/integration tests and are reviewed by security/QA:

1. **Non-disclosure:** instrument every request, response, log, analytics event, error, database fixture, object name, backup export, and scanner integration; assert no plaintext, raw file key, password, derived key, or fragment value crosses the browser/server boundary. Assert the HTTP request for a fragment link excludes the fragment.
2. **Tamper/authentication:** flip each ciphertext/tag/nonce/AAD/version field and substitute another object's ciphertext; assert decryption rejects before exposing plaintext and the server records no successful read.
3. **Expiry/deletion:** advance time past expiry, attempt fresh and previously captured download URLs/responses, then delete and repeat; assert server denial, browser refusal, object removal, and documented backup/cache purge behavior.
4. **Password:** assert password is never transmitted; wrong password and altered salt/KDF/wrapped-key data fail without plaintext; correct password succeeds; lost password follows the founder-approved irreversible/recovery behavior.
5. **Slug-only and leakage:** retrieve with only the slug and assert ciphertext cannot decrypt; test slug enumeration/rate limits; inspect referrers, history, logs, telemetry, crash reports, and third-party navigation for secrets.
6. **Replay/version:** replay an old response and nonce, reuse a single-use authorization if promised, and mix versions; assert the documented accept/reject result and no stale access after revocation.
7. **Mode separation:** assert private mode never invokes scanning or uploads plaintext; opt-in scanned mode requires explicit consent and displays its disclosure; assert its artifacts expire/delete independently.

Approval requires signed founder decisions, passing test artifacts with build/version identifiers, independent review of the browser and server boundary, and confirmation that implementation matches this model. Until then, label the feature “client-side encrypted” or “security design pending,” not “zero knowledge.”
