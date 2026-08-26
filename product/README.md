# Product shell

This is the product-only React/Vite shell for the file-sharing experience. It models the approved upload, progress, share, slug, and recovery UI states with accessible, responsive components.

Integration boundaries are intentional: client encryption/decryption, ciphertext storage, authentication, billing, quota policy, routing, and ad delivery are not implemented here. Do not place key material in logs, analytics, URLs outside the fragment, or server requests.

Run `npm install` and `npm run dev` from this directory. The root dashboard is not modified.
