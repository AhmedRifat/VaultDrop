# File-sharing experience — implementation-ready design

Status: MVP design contract · Owner: Designer · Beads: `Virtual-Comp-Codex-z82`

## Direction

Positivus-inspired, not a visual copy: confident black/white contrast, electric lime as the action signal, oversized geometric type, rounded modular cards, thick borders, and generous whitespace. The product should feel private, calm, and fast. Voice is plain: “Drop a file. Share it safely.”

**Assumptions:** desktop-first web app with mobile parity; client-side encryption is mandatory; the server receives ciphertext and non-secret metadata only; the decryption key is kept in a URL fragment or entered separately, never in the HTTP path; one file per MVP upload; anonymous users can upload; free users have an account quota; premium removes ads and increases quota.

**Founder decisions pending:** exact size/quota and retention per tier; premium price and billing provider; maximum file size and supported MIME types; link expiry presets; whether a free account is required to manage/revoke links; whether the key-in-fragment model is approved by threat-model review; ad network/category policy; product name, domain, and final copy.

## Page map

| Route/state | Purpose | Primary action |
|---|---|---|
| `/` landing + upload | Explain privacy and accept a file | Choose file / drop file |
| `/upload` upload progress | Show encrypt → upload → finalize | Cancel; retry on failure |
| `/share/:slug` share result | Confirm success and give safe share controls | Copy link; download QR; upload another |
| `/s/:slug` slug entry | Human-readable link landing when key is separate | Enter passphrase/key; continue |
| `/s/:slug#key` encrypted download | Resolve key locally, fetch ciphertext, decrypt locally | Download; verify file details |
| `/dashboard` free account | Links, quota, expiry, revoke | Upload; upgrade |
| `/premium` premium upsell | Compare limits and ad-free privacy | Start checkout |
| `/expired` expired link | Explain retention boundary | Return home |
| `/invalid` unknown/revoked link | Explain safe failure without leaking details | Return home |
| `/encryption-error` local encryption failure | Recoverable security error | Retry; change file |
| `/quota` quota exceeded | Explain remaining allowance and choices | Upgrade; manage files |

## Core flows

### Anonymous upload

Landing has a single dominant upload card: drop zone, “Choose a file”, size/type helper, and a compact privacy promise. On selection show filename, size, remove control, and “Encrypt & create link”. Consent copy says the file is encrypted in the browser before upload. After action, progress is staged: `Preparing` → `Encrypting` → `Uploading` → `Link ready`. Do not expose a fake percentage; show a determinate bar only when bytes are known.

Share result displays the link as a read-only field, `Copy link`, `Copy link + key` (only if founder approves), expiry, file name/size, and “The key is in this link fragment and is not sent to the server.” Include a QR action on desktop and a native share action on mobile.

### Free account

Sign-up is optional after success and framed as “Keep control of your links”. Dashboard cards list file, created date, expiry, status, copy, revoke, and delete-local-record actions. The quota meter uses both text and a bar. Anonymous-to-account migration must preserve the just-created link without re-uploading.

### Premium

Premium is an in-context upsell: quota card at 80% and quota error at 100%; ad slot replacement; longer expiry/large-file benefits only if approved. Keep comparison to three rows maximum and show one clear CTA. Never block an in-progress download with an upsell.

### Recipient download

Slug entry resolves only public, non-secret metadata: filename may be shown after successful authorization, not before if that leaks sensitive information. With fragment key, parse locally, fetch ciphertext, decrypt locally, verify integrity, then offer the browser download. States are `Ready to decrypt`, `Decrypting`, `Download ready`, and `Could not decrypt`. A passphrase form must never echo the secret and must support paste.

### Failure and recovery

- Expired: “This link has expired.” Show the expiry date if safe; offer sender contact only if a known account owner exists.
- Invalid/revoked: use one neutral message for unknown, malformed, and revoked links to reduce enumeration: “This link is unavailable or incorrect.”
- Encryption failure: preserve the selected file name locally, explain that nothing was uploaded, and offer retry/change file.
- Quota exceeded: show used/limit, estimated file size, `Upgrade`, and `Choose a smaller file`; never silently downgrade encryption.

## Responsive states

At ≥1024px, use a 12-column grid, max-width 1200px, two-column hero (copy + upload card), sticky desktop nav, and QR beside the share result. At 768–1023px, collapse to an 8-column grid and stack hero content above the card. At <768px, use one column, 16px page gutters, bottom-safe action bar, full-width buttons, compact nav, and a 44px minimum touch target. The drop zone remains tappable; do not require drag-and-drop. Long filenames wrap to two lines with a tooltip/details fallback. At <360px, stack share actions and allow horizontal scrolling only inside the link field.

## Component inventory

`SiteHeader`, `LogoWordmark`, `NavLinks`, `Hero`, `UploadDropzone`, `FileRow`, `PrivacyNote`, `PrimaryButton`, `ProgressStepper`, `ProgressBar`, `ShareLinkField`, `CopyButton`, `NativeShareButton`, `QRCodeButton`, `ExpiryBadge`, `QuotaMeter`, `AdSlot`, `PremiumBanner`, `PlanComparison`, `DashboardTable/Card`, `StatusBanner`, `SlugEntryForm`, `PassphraseField`, `DownloadPanel`, `Modal`, `Toast`, `Footer`.

Component contract: every async action exposes idle, hover, focus-visible, pressed, disabled, loading, success, and error. Buttons have verb-first labels. Destructive revoke/delete actions require confirmation; copy reports “Link copied” in a live region.

## Design tokens

```css
--ink: #111111; --paper: #F7F7F2; --white: #FFFFFF;
--lime: #B9FF66; --lime-dark: #7FBF35; --red: #D64545;
--muted: #666666; --line: #111111; --focus: #2457FF;
--radius-card: 24px; --radius-control: 12px; --border: 2px;
--space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
--space-5: 24px; --space-6: 32px; --space-7: 48px; --space-8: 64px;
--font-display: "Space Grotesk", "Arial Black", sans-serif;
--font-body: Inter, Arial, sans-serif; --shadow-card: 6px 6px 0 var(--ink);
```

Use display type for H1/H2 and body type for controls. H1 target 64/1.0 desktop, 42/1.0 mobile; body 16/1.5; small helper 13/1.4. Lime is never the only status cue.

## Keyboard, focus, error, loading, accessibility

DOM order follows visual order. Skip link targets main. Drop zone is a labelled button/input, not a div-only target. Focus is a 3px solid blue outline with 3px offset and remains visible on dark and lime surfaces. Escape closes modals; focus returns to the trigger. Tab order prioritizes upload, submit, copy/share, then secondary actions. `aria-live="polite"` announces progress and copy success; `role="alert"` is reserved for blocking errors. All inputs have persistent labels, instructions, autocomplete where appropriate, and inline errors tied with `aria-describedby`.

Loading preserves layout, uses a labelled spinner only when indeterminate, disables duplicate submissions, and states what is happening. Errors name the problem, impact, and next action; never reveal encryption keys, raw server errors, or whether a private slug exists. Ensure WCAG AA contrast, visible text for icons, reduced-motion support, no color-only meaning, and a 44×44px touch target.

## Ads and premium upsell

Anonymous/free landing and share-result may contain one clearly labelled `Advertisement` slot below the primary task, never inside the upload/drop zone or download CTA. Reserve a fixed-height slot to prevent layout shift; collapse it entirely for premium. No ad script runs before consent where legally required, and ads cannot read file names, keys, ciphertext metadata beyond the approved page context, or download contents. The premium banner is dismissible, non-blocking, and does not appear during encryption/decryption.

## Licensed asset plan

- Positivus reference: inspiration only for layout language, contrast, spacing, and shape rhythm; do not copy proprietary illustrations, logos, or exact compositions.
- Open Peeps: permitted only if the shipped asset is sourced from the official CC0 release; record source URL, version/date, and attribution decision in the repository asset manifest. Use sparingly for empty/error states, with a solid fallback.
- Sapiens: license-gated. Do not ship, embed, or prototype as a production dependency until the applicable license is purchased/approved and the asset/version is recorded. Prefer CSS geometry or Open Peeps for MVP.
- Icons: use a permissive, documented icon set or inline CSS shapes; record license and version. All decorative art needs meaningful `alt=""`; informative art needs a text equivalent.

## Implementation notes and acceptance checklist

The frontend must model the state machine explicitly: `idle`, `selected`, `encrypting`, `uploading`, `ready`, `decrypting`, `download-ready`, `expired`, `invalid`, `encryption-error`, `quota-exceeded`. Client-side key material is never logged, sent in analytics, placed in query/path parameters, or rendered into copyable server requests. Verify every route above at mobile and desktop widths, with keyboard-only navigation, screen-reader announcements, reduced motion, slow network, offline interruption, and a 100% quota boundary.

**Founder sign-off required before implementation:** threat-model approval for key transport; tier limits/expiry; billing and ad policy; MIME/size policy; product copy/name; and final asset licenses.
