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
