# Postdated

Send a file that can't be opened before a date you choose, and optionally can't be opened after another.

- **Opens after:** enforced by [drand](https://drand.love) time-lock encryption. Nobody, including us, can open it early.
- **Stops opening after:** the key sits on a small Cloudflare Worker that hands it out only inside the window and deletes it at expiry.
- Files are encrypted in the browser. The server never sees them, and there are no accounts.

See [docs/PLAN.md](docs/PLAN.md) for the architecture, file format and roadmap.

## Repo layout

```
packages/core/   .postdated format, chunked AES-256-GCM, tlock (drand quicknet), API client
apps/worker/     Cloudflare Worker + D1: stores time-locked keys for "keys on server" files
apps/web/        Vite + React app (Vercel); the Android app will wrap it with Capacitor
```

## Develop

Needs Node 20 or newer.

```sh
npm install
npm test                     # unit tests for core and worker
npm run test:network         # core tests against the real drand network (~20 s)
npm run typecheck
```

Run the whole thing locally:

```sh
# terminal 1: the API on http://localhost:8787
npm run db:migrate:local -w @postdated/worker
npm run dev -w @postdated/worker

# terminal 2: the web app on http://localhost:5173
npm run dev -w @postdated/web
```

## Deploy

### API (Cloudflare Worker)

```sh
cd apps/worker
npx wrangler login
npx wrangler d1 create postdated        # paste the database_id into wrangler.jsonc
npm run db:migrate:remote
npx wrangler deploy
```

Then in `wrangler.jsonc`, set `ALLOWED_ORIGINS` to your web app's origin plus `https://localhost` (the Android app), and deploy again.

Optional human check: create a Turnstile widget in the Cloudflare dashboard, run `npx wrangler secret put TURNSTILE_SECRET`, and set `VITE_TURNSTILE_SITE_KEY` on the web app.

### Web app (Vercel)

Import the GitHub repo in Vercel with:

- **Root Directory:** `apps/web`
- **Framework preset:** Vite
- **Environment variable:** `VITE_API_URL` = your Worker's URL

Pushes to `master` deploy to production. To skip web deploys when only the Worker changed, set **Settings → Git → Ignored Build Step** to:

```sh
git diff --quiet HEAD^ HEAD -- . ../../packages/core
```

`apps/web/vercel.json` sets a strict Content Security Policy. It allows `https://*.workers.dev` for the API; if you put the Worker on a custom domain, add it to `connect-src`.

The build prints a warning that `crypto` was externalized for tlock-js. It's harmless: that code path only runs when `window.crypto` is missing.

## License

Apache-2.0
