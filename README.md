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

## Android app

The Android app is the web app packaged with [Capacitor](https://capacitorjs.com), plus a small native plugin
(`apps/web/android/app/src/main/java/app/postdated/PostdatedFilesPlugin.java`) that:

- receives files: "Open with Postdated" for `.postdated` files, and the share sheet for any file
  (a `.postdated` opens; anything else goes to the Lock screen),
- saves files through Android's "Save as" screen. Sending uses the system share sheet.

Needs JDK 21 and the Android SDK (Android Studio installs both). With an emulator or phone connected:

```sh
npm run android:run -w @postdated/web      # build, sync and install a debug build
```

To use a local API from the emulator, run the Worker (see above) and forward its port:
`adb reverse tcp:8787 tcp:8787`. Debug builds may talk plain http to `localhost`; release builds only use https.

Regenerate the icon and splash screens after changing `apps/web/scripts/make-app-assets.mjs`:
`npm run assets -w @postdated/web`.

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

### Android releases (GitHub Actions)

`.github/workflows/android-release.yml` builds a signed APK and App Bundle and publishes them as a GitHub release.
Start it by pushing a tag, or from **Actions → Android release → Run workflow**:

```sh
git tag v0.1.0 && git push origin v0.1.0
```

`versionName` comes from the tag; `versionCode` is `major*10000 + minor*100 + patch`.

One-time setup: create an upload key and store it as repository secrets. Keep the keystore and its passwords
somewhere safe outside the repo; you need the same key for every update.

```sh
keytool -genkeypair -v -keystore postdated-release.keystore -alias postdated -keyalg RSA -keysize 4096 -validity 10000

# macOS/Linux
base64 -w0 postdated-release.keystore | gh secret set ANDROID_KEYSTORE_BASE64
# Windows PowerShell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("postdated-release.keystore")) | gh secret set ANDROID_KEYSTORE_BASE64

gh secret set ANDROID_KEYSTORE_PASSWORD
gh secret set ANDROID_KEY_PASSWORD
gh secret set ANDROID_KEY_ALIAS --body postdated
gh variable set POSTDATED_API_URL --body https://postdated-api.<your-subdomain>.workers.dev
```

Without `POSTDATED_API_URL` the build still works, but the app can only lock files with the key inside the file.

`.github/workflows/ci.yml` runs typecheck, tests and the web build on every push and pull request, and builds a
debug APK you can download from the run's artifacts.

## License

Apache-2.0
