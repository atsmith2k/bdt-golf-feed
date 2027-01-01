# Agent Instructions — BDT Golf Feed (`bdt.ash10.dev`)

This project is synced with **ash10-vault** (`https://vault.ash10.dev`).

- **Never** read `.env` files, print secrets, or write credentials to disk.
- Run local builds, migrations, and dev commands with vaulted runtime env injection:
  ```bash
  avault run -p bdt-golf-feed -e prod -- npm run dev
  avault run -p bdt-golf-feed -e prod -- npm run db:migrate
  ```
- Call admin, cron, or backup endpoints through the scrubbed HTTP broker (`bdt-golf` service account):
  ```bash
  avault http -a bdt-golf -X GET https://bdt.ash10.dev/api/health
  ```
- In production (`npm start` -> `node scripts/vault-sync-start.mjs`), runtime secrets load via X25519 `env-lease` before booting `.next/standalone/server.js`, and `AVAULT_TOKEN` is stripped prior to app startup.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
