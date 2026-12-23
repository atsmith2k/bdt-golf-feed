# Deploying BDT Golf Network

The site runs as the app `bdt-golf-feed` on the ash10 panel (<https://ash10.johnnycode.ai>) and is served at <https://bdt.ash10.dev>. Every push to `master` builds and deploys. It is one long-running Node process (Next.js's standalone server) with the panel's own Postgres database.

## Panel settings

| Setting | Value |
| --- | --- |
| Branch | `master`, deploy on push |
| Runtime | node |
| Build command | `bash scripts/panel-build.sh` |
| Start command | `npm start` (runs `.next/standalone/server.js`, listening on the panel's `$PORT`) |
| Hostname | `bdt.ash10.dev` |
| Health check path | `/healthz` |

The build (`output: 'standalone'` in `next.config.js`) leaves a self-contained server in `.next/standalone`: the compiled app, only the `node_modules` files it loads, and copies of `public/`, `drizzle/` and the static assets. The full `node_modules` therefore does not stay in the release; the script parks it in the panel's `$BUILD_CACHE_DIR` and moves it back in for the next build, so `npm ci` runs only when `package-lock.json` or the Node version changes. Next's build cache lives there too. Each kept release is about 50 MB. It does not touch the database. `/healthz` answers 200 only when the server can query its database, and the panel switches traffic to a new release only after that, so a release that cannot reach the database never goes live.

DNS: an `A` record `bdt` pointing at the VM, in the `ash10.dev` zone on Vercel DNS. Without it the `*` wildcard sends the hostname to Vercel (`DEPLOYMENT_NOT_FOUND`).

## Environment variables

| Name | Scope | Notes |
| --- | --- | --- |
| `DATABASE_URL` | Runtime | Injected by the panel's **Database** card |
| `ADMIN_TOKEN` | Runtime | Password for `/admin`. `openssl rand -hex 32` |
| `GHIN_USERNAME` | Runtime | GHIN email or number |
| `GHIN_PASSWORD` | Runtime | GHIN password |
| `NEXT_PUBLIC_SITE_URL` | Build and runtime | `https://bdt.ash10.dev`; used for link-preview URLs and the links in emails |
| `EMAIL_API_KEY`, `EMAIL_FROM`, `EMAIL_API_URL` | Runtime | Optional; sends sign-in links and Ryder Cup emails through Remail: a sending-only Remail key, `BDT Golf Network <bdt@ash10.dev>` and `https://remail.foo/v1/emails`. Any Resend-compatible API works. Without the key and sender no email is sent and admins hand out sign-in links from the control room |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Runtime | Optional; turns on push notifications. `npx web-push generate-vapid-keys`, set once |
| `BACKUP_TOKEN` | Runtime | Lets the backup job download the database from `/api/backup`. `openssl rand -hex 32` |
| `CRON_SECRET` | Runtime | Optional; only to call `/api/cron/sync` from an external scheduler |

Values pasted with their `.env` quotes, or a site URL without `https://`, are accepted (`src/lib/env.ts`, `src/app/layout.tsx`).

## Database

The panel's Postgres, created from the app's **Database** card. The driver is node-postgres, so any Postgres works.

- **Migrations** run when the server starts: it applies whatever `drizzle/*.sql` the database has not seen. To change the schema, edit `src/lib/db/schema.ts`, run `npm run db:generate`, commit the new file in `drizzle/`, and push.
- **Backups** are taken off the VM, since the panel has none of its own. See [Backups](#backups).

### Moving the data from another Postgres (one time)

1. In the panel, add `SOURCE_DATABASE_URL` with the old database's connection string.
2. Point `DATABASE_URL` at the new, empty database and deploy.
3. On start the server migrates the new database and copies every table from the source in one transaction, logging the row counts (`[import] copied from SOURCE_DATABASE_URL: …`).
4. Delete `SOURCE_DATABASE_URL`. Leaving it is harmless: the import only runs while the target has no golfers.

## Backups

The private repository `atsmith2k/bdt-golf-backups` holds a full copy of the database, refreshed every day by a GitHub Actions job there:

1. The job calls `GET https://bdt.ash10.dev/api/backup` with `Authorization: Bearer <BACKUP_TOKEN>`. The site answers with every table as one JSON document, read in a single snapshot. Without `BACKUP_TOKEN` set on the server the route answers 404.
2. It checks the document (format, row counts, at least one golfer, and that it has not shrunk sharply since the last one) and commits it as `dump.json`. Rows are written one per line in a fixed order, so each day's commit holds only what changed and the repository's history is every backup ever taken.
3. If the download or a check fails, the job fails and GitHub emails the repository owner. The previous `dump.json` is left as it was.

`BACKUP_TOKEN` lives in two places: the app's environment in the panel, and the `BACKUP_TOKEN` secret of the backup repository. To rotate it, generate a new value (`openssl rand -hex 32`) and replace both.

### Restore

Into a new, empty Postgres (the script applies the migrations and refuses a database that already has rows):

```bash
git clone https://github.com/atsmith2k/bdt-golf-backups
# an older day: git -C bdt-golf-backups log --oneline -- dump.json, then git -C bdt-golf-backups checkout <commit>
DATABASE_URL=postgresql://... npm run db:restore -- bdt-golf-backups/dump.json
```

On the panel, where the database is only reachable from the app: create the new database from the **Database** card, start a second Postgres you can reach (or a local one), restore into that with the command above, then point `SOURCE_DATABASE_URL` at it for one start, as in the section above.

GHIN scores and handicap revisions can also be re-fetched by a sync; the generated feed history and announcements exist only in the database and its backups.

## Sync

- **Scheduled:** the server syncs the roster itself twice a day, at 11 PM and 7 AM Eastern time. The evening run puts that day's rounds in the feed the same night; the morning run picks up GHIN's overnight handicap revisions. The runtime log shows `[daily-sync] next run at …` on start and `[daily-sync] scheduled: synced N golfers, M new feed events.` after each run. To change the times or the time zone, edit `SYNC_HOURS` and `SYNC_TIME_ZONE` in `src/lib/syncSchedule.ts`.
- **Catch-up:** a start more than 25 hours after the last sync runs one straight away.
- **Manual:** **Sync All** in `/admin`, or **Sync** on one golfer.
- **External scheduler:** set `CRON_SECRET` and call `GET /api/cron/sync` with `Authorization: Bearer <CRON_SECRET>`. Without the secret the route answers 404.
- **Roster size:** a sync runs three golfers at a time, about a second each.

## Verify a deploy

1. Check `https://bdt.ash10.dev/healthz` for `ok`, `golfers`, `lastSyncedAt` and `ghinTokenReady`. The last field reports whether a non-expired GHIN token is cached. It can be false before a lookup or between syncs. Database health alone controls the HTTP status.
2. `/` shows the feed and `/roster` the roster.
3. `/admin/login` accepts `ADMIN_TOKEN`; the **GHIN Auth** panel reads **Active**.
4. **Sync All** updates every golfer's "Last synced" time.

## Troubleshooting

- **`/healthz` returns 503** — the server cannot reach its database, or the schema is missing. The runtime log has the reason (`[instrumentation] database migration failed: …`).
- **`DATABASE_URL must be a Postgres connection string`** — the variable holds something that is not a `postgres://` URL.
- **Admin login keeps returning to the login page** — `ADMIN_TOKEN` is unset on the server.
- **Admin action returns 403 `Bad origin`** — the request's `Origin` host is not the host the site was opened on. Open the admin on the public hostname, not an IP or internal address.
- **GHIN panel shows no token** — wrong `GHIN_USERNAME` / `GHIN_PASSWORD`. Click **Refresh Token**; the inline error is GHIN's response verbatim. 400 with `digital_profile` means bad credentials.
- **`npm ci` says the lock file is out of sync (`Missing: … from lock file`)** — the lockfile was regenerated on another OS with `node_modules` present, which drops optional packages for other platforms. Delete `node_modules` and `package-lock.json`, run `npm install`, and commit.
- **`[start] .next/standalone/server.js is missing`** — the release was not built with `npm run build`. Check the panel's build command is `bash scripts/panel-build.sh`.
- **A new file read at runtime is not found** — the server runs from `.next/standalone`, which holds only what the build traced plus what `scripts/assemble-standalone.mjs` copies. Add the directory there.
- **`Server Reference ID did not match` in the log** — internet scanners probing for server actions, which this app does not have. The requests are rejected.

## Roster management

Open **Control Room → Roster** to search by name, club, sign-in email or GHIN. Use **Add by GHIN** to import a profile or **Add manually** to create one without GHIN. Leave the index blank for NH. A plus handicap uses the golf convention, e.g. +1.2. Manual profiles use the golfer ID in their links and do not participate in GHIN sync or feed backfills. Edit their names, clubs and indexes from the roster. Use the access controls below it to change sign-in emails or roles.

**Invitations** sends a private link to the player using the configured mail service and site URL. The link expires after seven days. Resending replaces the old link once the mail service accepts the message. Cancelling invalidates it. A player can submit only once. Their sign-in email is fixed to the invited address.

**Review** lists private submissions. Check the name, address and optional GHIN before approving. Approval publishes the player and a welcome event and grants player access to that email. For GHIN members the live profile takes precedence over submitted details. Declining leaves the roster unchanged. To correct a submitted request, decline it and invite the golfer again.

Migration 0009 makes the unique GHIN field nullable and adds RosterRequest. Deploy the migration before admitting manual profiles. A rollback to code requiring every golfer to have a GHIN is incompatible with existing manual profiles.

Run the roster tests with `avault run -p bdt-golf-feed -e prod -- npm run test:roster`. They use in-memory PostgreSQL and simulated email and GHIN responses. They never send invitations or change the live roster.
