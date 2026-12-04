# Postdated — Architecture & Implementation Plan

## Overview

Postdated sends a file that opens only after an unlock time and, optionally, only before an expiry time. All encryption and decryption happen on the user's device. The server never sees the file, and there are no accounts.

The sender always gets back an encrypted `.postdated` file to share however they like (WhatsApp, email, a USB stick). The two modes differ only in where the file's key lives.

| | Keys on server | Keys in file |
| --- | --- | --- |
| Opens after unlock time | Yes, enforced by drand | Yes, enforced by drand |
| Opens before expiry time | Yes, the server deletes the key at expiry | Not offered |
| Needs the Postdated server | Yes, to fetch the key | No |
| Internet needed to open | Postdated API + drand | One small request to any drand relay |
| Available on | Web and Android | Web and Android |

**What is guaranteed, and by whom**

- **Not before (no trust needed):** the file key is time-lock encrypted (tlock) to the drand round for the unlock time. Nobody can decrypt it before the League of Entropy publishes that round: not the recipient, not the server operator, not someone holding a database dump.
- **Not after (trust in the server):** the Worker hands out the wrapped key only between unlock and expiry, then deletes it. Drand signatures are public forever, so no cryptographic "not after" exists. That is why expiry is a server-only feature.
- **Expiry stops first opens only:** anyone who opened the file inside the window can keep the plaintext.
- **The file is the secret:** the server holds only the wrapped key, never the file. Whoever holds the `.postdated` file can open it inside the window, so it should be shared like a password.

## Architecture

One TypeScript codebase runs everywhere: a static web app on Vercel, wrapped by Capacitor for Android. A small Cloudflare Worker with D1 stores wrapped keys. Drand quicknet acts as the public clock.

```mermaid
flowchart LR
  S["Sender app<br/>(web or Android)<br/>encrypts file with K<br/>wraps K with tlock"]
  F[".postdated file<br/>encrypted file + header<br/>sent over any channel"]
  W["Cloudflare Worker + D1<br/>keeps W and the two times<br/>hands out W only in the window<br/>deletes W at expiry"]
  R["Recipient app<br/>(web or Android)<br/>unwraps K with the beacon<br/>decrypts and saves"]
  D["drand quicknet<br/>League of Entropy<br/>a signature every 3 s"]
  S --> F --> R
  S -- "POST W + times<br/>(keys on server only)" --> W
  W -- "W, only inside the window" --> R
  D -- "round signature, after unlock" --> R
```

To get K, the recipient needs three things together: the file, W from the Worker (or the header), and the drand signature for the unlock round. In *keys in file* mode the Worker is skipped: W travels inside the `.postdated` header.

| Part | Choice | Why |
| --- | --- | --- |
| Web app | Vite + React + TypeScript single-page app, hosted on Vercel | Static build with no server rendering, so the same bundle can ship inside the Android app |
| Android app | Capacitor wrapping the web build | One codebase and an identical file format |
| File encryption | WebCrypto AES-256-GCM, chunked | Built into browsers and Android WebView, and fast |
| Time lock | `tlock-js` + `drand-client` against drand **quicknet** (3-second rounds) | The drand team's own library; quicknet is the network tlock is built for |
| API | Cloudflare Worker (plain `fetch` handler, no framework) | Three endpoints; built-in Cron Triggers and rate limiting |
| Database | Cloudflare D1 | Each row is under 1 KB, and it pairs naturally with the Worker |
| Abuse control | Cloudflare Turnstile (optional) + the Workers rate-limiting binding | Keeps the API usable without login |

Repo layout (npm workspaces):

```
postdated/
  packages/core/   .postdated format, chunked AES-GCM, tlock wrap/unwrap, round math, API client
  apps/web/        Vite SPA (Vercel) + Capacitor android/ project
  apps/worker/     Cloudflare Worker, D1 migrations, cleanup cron
```

## Crypto and the .postdated file format

Each file gets a fresh random 256-bit key K. The file is encrypted with K, and K is tlock-encrypted to the unlock round. No RSA keypair is needed, because tlock already works like a public key tied to a moment in time.

1. **Key:** K = 32 bytes from `crypto.getRandomValues`. K stays in memory only and is zeroed after use.
2. **Payload:** `uint32 meta length | meta JSON {name, type, size} | file bytes`. The filename is inside the encryption, so the header reveals only the times.
3. **Chunked AES-256-GCM:** the payload is split into 1 MiB chunks. Each chunk's 12-byte nonce = 7-byte random prefix ‖ 4-byte big-endian counter ‖ 1-byte last-chunk flag. The header bytes are the associated data (AAD).
   - The counter blocks reordering, the last-chunk flag blocks truncation, and the AAD blocks header edits.
   - After decryption the plaintext length must equal `meta.size`.
4. **Time lock:** round = the first quicknet round published at or after the chosen unlock time (so it never opens early, at most 3 s late). W = `timelockEncrypt(round, K)`, about 500 bytes of age-armored text.
5. **Where W goes:** in *keys on server* mode, W goes to the Worker and the header stores the API URL and lock ID. In *keys in file* mode, W goes into the header.

File layout:

```
"PDT1" (4 bytes) | header length (uint32 BE) | header (JSON, UTF-8) | encrypted chunks...

header = {
  "v": 1,
  "mode": "server" | "embedded",
  "chain": "<quicknet chain hash>",
  "round": 1234567,
  "unlockAt": "2027-01-01T00:00:00.000Z",  // publish time of `round`
  "expiresAt": "2027-01-08T00:00:00.000Z", // server mode only
  "api": "https://api.example.com",        // server mode only
  "lockId": "<128-bit random, base64url>",  // server mode only
  "wrappedKey": "<tlock ciphertext>",       // embedded mode only
  "chunkSize": 1048576,
  "noncePrefix": "<7 bytes, base64>"
}
```

The header's times are for display. The real gates are the drand round and the server's own copy of the times. Quicknet's chain hash and public key are pinned in `packages/core/src/round.ts`. Beacons are fetched from api.drand.sh, api2.drand.sh, api3.drand.sh and drand.cloudflare.com in turn, and every beacon's signature is verified against the pinned key.

## Flows

Both modes share one lock flow and one open flow. They differ only at the step where the wrapped key W is stored or fetched.

### Locking a file (sender)

1. Pick a file and an unlock time. Setting an expiry picks *keys on server*; leaving it at "Never" picks *keys in file*.
2. The app generates K, computes the drand round for the unlock time and wraps K with tlock: W = `timelockEncrypt(round, K)`.
3. *Keys on server:* `POST /v1/locks` with W, round, unlock and expiry times, and a Turnstile token if enabled. The Worker returns `lockId` and `deleteToken`. *Keys in file:* W goes into the header instead.
4. The app writes the header, encrypts the file in chunks and offers `filename.postdated` for download. In server mode the browser remembers the delete token so the sender can cancel the lock later.
5. The sender shares the `.postdated` file over any channel.

### Opening a file (recipient)

1. Drop the `.postdated` file on the web app, or choose "Open with Postdated" on Android.
2. The app reads the header. Before the unlock time it shows a countdown and opens the file by itself when it runs out. The local clock only drives this countdown and can't unlock anything.
3. The app gets W:
   - *Keys in file:* from the header.
   - *Keys on server:* `GET /v1/locks/{lockId}` (only from API origins the app trusts). The Worker answers `423` before unlock, `200` with W inside the window, and `410`/`404` after expiry or deletion.
4. K = `timelockDecrypt(W)`. tlock-js fetches the round's beacon from drand. If the round isn't published yet, it fails with "too early" and the app keeps waiting.
5. The app decrypts chunk by chunk, checks every GCM tag and offers the file under its original name. A failed tag stops it with "This file is damaged or was changed after it was locked".

## Backend: Worker API and D1

The Worker has three endpoints and one cron job. It stores only W and the times, and it hands W out only inside the window. Handing W out early would let a recipient keep it and open the file after expiry.

| Method | Path | Does | Responses |
| --- | --- | --- | --- |
| `POST` | `/v1/locks` | Stores W with its round, unlock and expiry times | `201 {lockId, deleteToken}` · `400` invalid · `403` Turnstile failed · `413` too large · `429` rate limited |
| `GET` | `/v1/locks/{id}` | Hands out W inside the window | `200 {wrappedKey, round, unlockAt, expiresAt}` · `423 {unlockAt}` too early · `410` expired · `404` unknown or deleted |
| `DELETE` | `/v1/locks/{id}` | Sender revokes early with `Authorization: Bearer <deleteToken>` | `204` · `403` wrong token · `404` |

All times are unix milliseconds. **Checks on `POST`:** `unlockAt` must be the publish time of `round`; expiry at least 1 minute after unlock and at least 1 minute from now; expiry at most 2 years ahead; W under 2 KB; body under 8 KB.

```sql
CREATE TABLE locks (
  id           TEXT PRIMARY KEY,   -- 128-bit random, base64url
  wrapped_key  TEXT NOT NULL,      -- tlock ciphertext of K
  round        INTEGER NOT NULL,
  unlock_at    INTEGER NOT NULL,   -- unix ms
  expires_at   INTEGER NOT NULL,   -- unix ms
  delete_hash  TEXT NOT NULL,      -- SHA-256 of deleteToken
  created_at   INTEGER NOT NULL
);
CREATE INDEX locks_expires_at ON locks (expires_at);
```

- **Cleanup:** a Cron Trigger every 15 minutes deletes rows with `expires_at <= now`. `GET` also checks `expires_at` and deletes on a hit, so expiry is exact to the millisecond between cron runs.
- **Clock:** the Worker trusts its own `Date.now()`. Drand separately enforces the unlock side.
- **CORS:** `GET` is open to any origin (third-party openers welcome). `POST`/`DELETE` are limited to `ALLOWED_ORIGINS` (the web app and the Capacitor origin `https://localhost`).
- **Logging:** never log lock IDs, tokens or wrapped keys.

## Android app

The Android app is the web build packaged with Capacitor. The UI and crypto run locally from the APK, so *keys in file* mode keeps working even if the Postdated website and API are down.

- **Setup:** `npx cap add android` inside `apps/web`. Each release runs `vite build` and then `npx cap sync`.
- **WebCrypto:** Capacitor serves the app from `https://localhost`, which counts as a secure context, so `crypto.subtle` works in the WebView.
- **Receiving files:** intent filters for `ACTION_VIEW` (`.postdated`, `application/x-postdated` and `application/octet-stream`, which chat and mail apps use for unknown files) and `ACTION_SEND` (any file). A small Java plugin, `PostdatedFilesPlugin`, holds the incoming URI until the web layer takes it. The web layer checks the magic bytes: a `.postdated` goes to the Open screen, anything else to the Lock screen.
- **Reading files:** the WebView fetches the content URI through Capacitor's local server (`convertFileSrc`), so incoming files are streamed, not base64-encoded across the bridge.
- **Saving and sharing:** outgoing files are written to the app cache with `@capacitor/filesystem`, then either saved through the system "Save as" screen (`ACTION_CREATE_DOCUMENT`, in the plugin) or sent with `@capacitor/share`.
- **Debug only:** a network security config lets debug builds reach a local API over plain http on `localhost` (`adb reverse tcp:8787 tcp:8787`). Release builds are https-only.
- **Nice to have:** `@capacitor/local-notifications` reminds the recipient when a received file unlocks.

## Implementation plan

Four phases, each finished by a test you can run.

### Phase 1: Core library (`packages/core`) — done

- [x] `.postdated` reader and writer: magic, header, header as AAD
- [x] Chunked AES-256-GCM encrypt and decrypt over `Blob` slices, as streams
- [x] tlock wrap and unwrap with tlock-js, with quicknet pinned and relay fallbacks
- [x] Unit tests: round trip at every size around chunk boundaries, edited header, truncated file, dropped last chunk, swapped chunks, appended bytes, wrong key, opening early
- [x] Network test against real drand: locks a key and a 3 MB file a few seconds ahead, fails to open at once, opens afterwards

### Phase 2: Worker and D1 (`apps/worker`) — done, not deployed

- [x] D1 migration, the three endpoints and `POST` checks
- [x] Cleanup cron, optional Turnstile, rate limiting, CORS
- [x] Tests: before, inside and after the window, delete token, cleanup, CORS, plus a full lock-and-open run through `@postdated/core`
- [x] Smoke test against local D1 with `wrangler dev`
- [ ] Create the D1 database, apply migrations remotely, deploy

### Phase 3: Web app (`apps/web`) — built, not deployed

- [x] Lock screen: file picker, "Opens" and "Expires" rows (setting an expiry is what puts the key on the server; "Never" keeps it in the file), a Sent list with Cancel
- [x] Open screen: drop zone, countdown that opens the file by itself, clear errors for too early, expired, revoked and damaged
- [x] A small "?" sheet with four plain lines on what is and isn't guaranteed
- [x] Vercel config with a strict Content Security Policy
- [x] Browser end-to-end test in headless Edge: both modes locked through the UI, refused before unlock, opened after, bytes identical
- [ ] Deploy to Vercel and point it at the deployed Worker
- [ ] Later: stream large files to disk with the File System Access API instead of holding them in memory (v1 cap: 2 GB)

### Phase 4: Android (Capacitor) — done

- [x] Capacitor 9 project (`app.postdated`), icon and splash, intent filters and the file plugin
- [x] Save through "Save as", send through the share sheet, receive from "Open with" and the share sheet
- [x] Tested on an Android 16 emulator: picked a file with the system picker, locked it (key on the local Worker), saved it, opened it from the Files app with "Open with", watched the countdown open it, saved the decrypted copy (identical bytes); shared a file into the app, locked it with the key inside, reopened it with the in-app picker
- [x] Release build (R8-minified, signed) installed and opened a file
- [x] GitHub Actions: CI with a debug APK artifact; tagged releases build a signed APK + AAB and publish a GitHub release
- [ ] Add the signing secrets and cut the first release
- [ ] Large-file test on a low-end phone (incoming files are read whole into memory; suggested cap 500 MB)
- [ ] Play Store listing (optional)

## Limitations and later ideas

The unlock time is enforced cryptographically. Expiry is a promise from the server. The UI says this plainly.

**Known limitations**

- Expiry relies on trusting the operator to delete keys on time. Deletion can't be proven to the user.
- Anyone who opened the file inside the window can keep the plaintext.
- The `.postdated` file works like a bearer token: whoever has it can open it inside the window.
- If drand quicknet stalls, files can't open until it resumes. The ciphertexts stay valid. Unlock precision is 3 seconds, one drand round.
- tlock-js refuses to decrypt while the device clock says it's too early, so a phone with its clock set far behind can't open an unlocked file until the clock is fixed.
- *Keys in file* mode has no expiry. After unlock, any tlock tool can open the wrapped key.
- If the Postdated API shuts down for good, *keys on server* files can never be opened.

**Later ideas**

- Optional passphrase, mixed into K through Argon2id or PBKDF2. This removes the bearer-file risk.
- Read once: the Worker deletes W after the first successful fetch.
- Hosted mode: upload the `.postdated` to Cloudflare R2 and share a link instead of a file.
- Publish the `.postdated` format spec so anyone can write a compatible opener.
