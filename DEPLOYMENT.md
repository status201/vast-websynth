# Deployment

WebSynth is a static site. Build, then serve the output folder. (The repo also
ships an *optional* MCP server you can host alongside it — that is a separate,
skippable artifact; see [Hosting the MCP server](#hosting-the-mcp-server). The
app itself never talks to it and works exactly the same without it.)

```bash
npm run build   # → dist/
```

Deploy the **contents of `dist/`** as the web root. It contains the hashed
`index.html`, `dist/assets/` (JS/CSS), and `dist/worklets/` (the AudioWorklets,
copied from `public/`). Any static host works (Netlify, Vercel, GitHub Pages,
S3, nginx, …). HTTPS is required for the AudioWorklet API and MIDI.

## Hosting at the domain root (default)

No configuration needed. Serve `dist/` at `https://example.com/`.

## Caching

Files under `dist/assets/` have content hashes in their names and can be cached
forever. **Three files keep their names across releases and must not be cached
for long** (`Cache-Control: no-cache` is right for them):

- `/` (`index.html`) — it names the hashed chunks of the current release;
- `/sw.js` — the browser checks it for updates, and a stale copy keeps an old
  release in charge;
- `/offline-manifest.json` — the build's list of every app file, which the About
  card's **Play offline** downloads and a new service worker reads to refresh a
  device's offline copy
  ([play-offline](specs/features/play-offline.md) REQ-the-build-writes-the-file-list, REQ-the-copy-survives-a-release). A stale list
  belongs to the previous version, so the refresh rejects it and the update waits.

**Don't empty `assets/` when you deploy.** Copy the new `dist/` over the old one,
and prune old files only afterwards, keeping at least the previous release's.
A tab opened before the deploy keeps running the old release, and fetches that
release's hashed files later: a demo song on click, a dialog's chunk on first
open. A file whose content didn't change comes back under the same name, but
any file that changed is gone if `assets/` was emptied, and that click 404s.
Hashed names never collide, so leftovers cost only disk space. If a file is
missing anyway, the old tab notices that the server is on a newer version and
offers **Reload** instead of a Retry that can't work
([version-skew](specs/features/version-skew.md) REQ-a-deploy-keeps-the-previous-assets).

## Security headers

The **Content-Security-Policy is a `<meta>` tag in `index.html`**, so it ships
with the build and needs no host configuration anywhere
(`specs/features/untrusted-input.md` REQ-defence-in-depth-at-delivery). Its
`style-src` has **no `'unsafe-inline'`**; only `vite dev` adds it (for Vite's
injected styles), so check a CSP change against `npm run build && npx vite preview`,
not the dev server.

Four more headers cannot ride in that tag — `<meta http-equiv>` carries no header
but `Content-Security-Policy`, and `frame-ancestors` is ignored even inside that
one — so `dist/_headers` carries them in **Netlify / Cloudflare Pages** format,
where it is picked up automatically. It is an inert text file on every other host,
so **if you deploy elsewhere, set all four yourself**:

```
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Permissions-Policy: geolocation=(), payment=(), interest-cohort=()
```

<details>
<summary>nginx</summary>

```nginx
add_header X-Frame-Options            "DENY"        always;
add_header X-Content-Type-Options     "nosniff"     always;
add_header Referrer-Policy            "no-referrer" always;
add_header Permissions-Policy         "geolocation=(), payment=(), interest-cohort=()" always;
```
</details>

<details>
<summary>Vercel (<code>vercel.json</code>)</summary>

```json
{
  "headers": [{
    "source": "/(.*)",
    "headers": [
      { "key": "X-Frame-Options",        "value": "DENY" },
      { "key": "X-Content-Type-Options", "value": "nosniff" },
      { "key": "Referrer-Policy",        "value": "no-referrer" },
      { "key": "Permissions-Policy",     "value": "geolocation=(), payment=(), interest-cohort=()" }
    ]
  }]
}
```
</details>

<details>
<summary>Apache (<code>.htaccess</code>)</summary>

```apache
Header always set X-Frame-Options "DENY"
Header always set X-Content-Type-Options "nosniff"
Header always set Referrer-Policy "no-referrer"
Header always set Permissions-Policy "geolocation=(), payment=(), interest-cohort=()"
```
</details>

**GitHub Pages and S3 (without CloudFront) cannot set response headers at all.**
The `<meta>` CSP still applies there; the app is simply framable. That is an
accepted trade-off for those hosts, not an oversight.

## Hosting in a subfolder

All seven AudioWorklets are loaded by **absolute path** —
`/worklets/ladder-filter.js`, `/worklets/compressor.js`,
`/worklets/recorder.js`, `/worklets/limiter.js`, `/worklets/sync-osc.js`,
`/worklets/flanger.js` and `/worklets/reverse-delay.js`. With the default config they
resolve to the domain root, so under a subpath they 404. `Engine.init()` awaits
the first three with no fallback, so **any one** of them missing fails the boot
and audio never starts. `limiter.js` is loaded at boot too, but a failure is
caught: the master then plays unlimited, with only a console error to show it. `sync-osc.js` loads only when oscillator sync is first
switched on, `flanger.js` when a flanger is and `reverse-delay.js` when a delay is
set to REVERSE; missing, each fails quietly and retries on the next use — sync
stays off, the flanger stays bypassed, the REVERSE wet stays silent — which makes
them the easy ones to miss when checking a subfolder deploy.

To host at e.g. `https://example.com/synth/`, set `base` in
`vite.config.ts`:

```ts
export default defineConfig({
  base: '/synth/',   // must match the subfolder, leading + trailing slash
  // …
});
```

Then rebuild (`npm run build`) and deploy `dist/` into that subfolder. Vite
rewrites the asset and worklet URLs to `/synth/…` accordingly.

Offline support does **not** follow `base`: the service worker, its precache list
and **Play offline**'s file list all use root paths (`/sw.js`,
`/offline-manifest.json`, `/assets/…`), so under a subfolder the app runs but
cannot be saved for offline play.

## Hosting the MCP server

Optional, and entirely separate from the static site. `mcp-v<version>.zip`
contains a small Node server that exposes the song/preset authoring tools over
**Streamable HTTP**, so anyone can add them as a Claude connector without
cloning this repo:

```bash
claude mcp add --transport http websynth https://vast.status201.com/mcp
```

It is **authless and read-only** — twelve tools, all pure functions over a public
document format, no filesystem writes. See
[mcp-server](specs/features/mcp-server.md)
REQ-the-http-transport-is-stateless/REQ-the-remote-profile-is-read-only,
mcp-server.md REQ-the-public-endpoint-is-bounded-not-authenticated for the contract and
[ADR-020](specs/decisions/adr-020-remote-mcp-is-authless-and-read-only.md) for
why those two go together.

> **Never enable a Node.js application on the site's own domain.** Plesk's
> Node.js extension puts Phusion Passenger in front of the whole document root,
> which changes how static files are served. `/worklets/*.js` must arrive with a
> JavaScript MIME type or `audioWorklet.addModule` throws and **the app loads but
> makes no sound**; `/sw.js` must stay at root scope, and `/site.webmanifest`
> must keep its type. The layout below keeps Passenger on a subdomain of its own
> and reaches it by proxy, so nginx serves `dist/` for every path but `/mcp`.

### Getting the bundle

`npm run release` produces `mcp-v<version>.zip`, but you usually want it *before*
committing to a version number — deploy the server, point Claude at it, find out
whether the Plesk config is right. So:

```bash
npm run pack:mcp                 # -> mcp-v<version>.zip
npm run pack:mcp -- --out /tmp/x.zip
```

It touches nothing else: no version bump, no CHANGELOG, no git. Both paths call
the same packer, so what you test is byte-for-byte the layout a release ships.
The only difference is a provenance line in the bundle's `README.txt` recording
the commit it came from and whether the tree was dirty — worth reading when you
are trying to work out what a box is actually running.

### Requirements

- Node **≥ 22**, and the **newest LTS the panel offers**. The bundle is compiled
  `target: 'node22'` and uses no API newer than that. This endpoint is public and
  unauthenticated, so its HTTP parser is reachable by anyone: move to a newer major
  before the one it runs on stops getting security fixes.

  | Major | Security fixes until |
  | --- | --- |
  | 22 | 2027-04-30 |
  | 24 | 2028-04-30 |
  | 26 | 2029-04-30 |

  The dates come from the [Node.js release schedule](https://github.com/nodejs/Release#release-schedule),
  which also lists newer majors. Skip 21, 23 and 25: they were never LTS and are out
  of support. Changing the major needs no new upload: pick it in the panel,
  **Restart App**, then run the checks under "Verifying a deploy".
- **No dependencies.** There is no `dependencies` block (ADR-003) — do not run
  `npm install` on the server; there is nothing to install.
- The zip ships `dist/song-core.mjs` prebuilt. The deployed entry deliberately
  does *not* self-build ([mcp-server](specs/features/mcp-server.md) REQ-local-entries-self-build-the-core): a
  missing bundle fails loudly at boot rather than shelling out to a bundler on
  an unauthenticated request.

### Plesk, panel only (no shell)

1. **Add a subdomain** — e.g. `mcp.status201.com` — and enable **Let's Encrypt**
   on it.
2. Unzip `mcp-v<version>.zip` and put the **contents of `websynth-mcp/`** in the
   subdomain's **Application Root**, *not* in `httpdocs`. Nothing in the bundle
   should be publicly downloadable; Passenger serves the app, not the folder.
3. **Node.js** on that subdomain:

   | Field | Value |
   | --- | --- |
   | Node.js version | the newest **LTS** the panel offers — 22.x or above (see "Requirements") |
   | Application Root | where you unzipped (one level above Document Root) |
   | Document Root | `httpdocs` — leave it empty |
   | Application Startup File | `app.js` |
   | Application Mode | production |

   Do **not** click "NPM install".
4. On **`vast.status201.com`** → *Apache & nginx Settings* → **Additional nginx
   directives**:

   ```nginx
   location ^~ /mcp {
       proxy_pass            https://mcp.status201.com/;
       proxy_ssl_server_name on;
       proxy_set_header      Host mcp.status201.com;
       proxy_set_header      X-Forwarded-Proto https;
       proxy_set_header      X-Forwarded-For $remote_addr;
       proxy_http_version    1.1;
       client_max_body_size  1m;
       proxy_read_timeout    30s;
   }
   ```

   - `^~` stops any regex `location` Plesk injects from claiming the path, and
     the longer prefix already beats the document root's `location /`. Every
     other path keeps being served from `dist/` exactly as before.
   - The trailing `/` on `proxy_pass` strips the `/mcp` prefix, so the app is
     reached at `/`. It accepts the POST on any path
     ([mcp-server](specs/features/mcp-server.md) REQ-the-request-path-is-not-matched), so the mount point is
     not baked into the code.
   - **`X-Forwarded-For` is overwritten (`$remote_addr`), not appended.** The
     rate limiter keys on the first hop; appending would let an unauthenticated
     caller choose its own bucket by sending the header itself. This is the one
     line the code cannot enforce, and the first thing to check if the limiter
     ever looks ineffective.
   - `client_max_body_size 1m` mirrors `MAX_MCP_REQUEST_BYTES`, so oversized
     bodies are refused at the edge and never reach Node.

### With root SSH (simpler, if you have it)

Skip the subdomain. Run `app.js` under a systemd unit on `127.0.0.1:8787`
(`PORT` and `HOST` are read from the environment) and change the directive's
first four lines to a single `proxy_pass http://127.0.0.1:8787;`. Nothing else
differs.

### Verifying a deploy

**Check the subdomain first, then the proxy.** In that order the two failures
cannot be confused: the first says whether the Node app runs at all, the second
whether nginx reaches it. Doing it the other way round makes one error message
stand for both problems.

```bash
# 1. The app itself, straight at the origin — no proxy involved.
curl -s https://mcp.status201.com/healthz            # {"ok":true,"version":"…"}
```

If that fails, nothing below can pass: fix the Plesk Node.js app first (see
"When it doesn't work"). If it succeeds:

```bash
# 2. Through the proxy on the main domain.
#    NOTE the path: the directive matches `^~ /mcp` and proxy_pass's trailing
#    slash strips that prefix, so the health check is /mcp/healthz — /healthz at
#    the root is NOT proxied and will always be Plesk's own 404.
curl -s  https://vast.status201.com/mcp/healthz      # {"ok":true,"version":"…"}
curl -si https://vast.status201.com/mcp | head -1    # 405 — there is no SSE stream
curl -s  https://vast.status201.com/mcp -X POST \
  -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'   # 12 tools, no save_*
```

### When it doesn't work

The failure tells you which half is wrong, if you read what produced it:

| What you see on `/mcp` | What it means |
| --- | --- |
| A **Plesk error page** (`<!DOCTYPE html>`, `/error_docs/styles.css`) — 404 or 403 | nginx never proxied: the request was served by the static site. The `location ^~ /mcp` block is missing, wasn't saved, or Plesk rejected the config. Nothing reached Node. |
| **502 / 504** | The block *is* live and nginx tried, but could not reach the upstream. The Node app is stopped, or the subdomain's certificate/SNI is failing. |
| **405** with `Allow: POST` | It works. That is our answer — `GET` offers no stream by design (REQ-no-sse-every-response-is-one-json-body). |
| A JSON-RPC body | It works. |

The distinction that matters: **a Plesk-styled error page is never from us.** This
server only ever answers JSON, so any HTML means the request did not get to it.

The same rule applies one level down, on the **subdomain** itself:

| What you see on `https://<subdomain>/healthz` | What it means |
| --- | --- |
| A **Plesk 404** | nginx served that subdomain *statically* — Passenger never saw the request. Node.js is not enabled or not running on it, so an empty `httpdocs` answered instead. Start with step 1 below. |
| A **Passenger error page** or a **500** | Passenger *is* wired in and tried to start the app, and the app failed. This is the good kind of failure: the reason is in the log (step 4). |
| **JSON** | The app is healthy. Any remaining problem is the nginx directive on the main domain, not the server. |

A clean static 404 and a Passenger error mean opposite things — the first says the
runtime was never invoked, the second says it was. Reading which one you have
saves checking the app for a fault that is really a panel toggle.

Plesk specifics worth checking, in order:

1. **Node.js is enabled on the subdomain at all.** The panel's button is a
   toggle: if it reads *"Enable Node.js"* it is currently **off**, and nginx is
   serving `httpdocs` statically. It should read *"Disable Node.js"*. This is the
   usual cause of a clean Plesk 404 on the subdomain.
2. The **Application Startup File is `app.js`**, and the files sit in the
   *Application Root* — `app.js` and `dist/song-core.mjs` directly in it, **not**
   in `httpdocs`. Put them in `httpdocs` and Passenger never finds the entry.
3. **Restart App** after replacing any file. Plesk does not pick up changes on
   its own, so a fixed deploy can keep serving the broken one.
4. **Apache & nginx Settings → Additional nginx directives** on the *main* domain
   actually contains the block, and the page was **saved without an error**.
   Plesk validates the config on save and refuses invalid input — a block that
   never applied often means a save that silently failed.
5. Node's own output: the app logs `[websynth-mcp] ready (http, v…)` on a
   successful boot, and a missing `dist/song-core.mjs` fails loudly at start
   rather than at the first request.

The half that actually breaks — **the static site must be unchanged**:

```bash
curl -si https://vast.status201.com/worklets/ladder-filter.js | grep -i content-type
curl -si https://vast.status201.com/sw.js | grep -i content-type
curl -si https://vast.status201.com/site.webmanifest | head -1
```

Then hard-reload the site and **confirm it makes sound** — that is the real
assertion behind the worklet MIME type; a header check can pass while the
browser still refuses the module. Check DevTools → Application → Service Workers
still shows the worker active at scope `/`.

Finally, add the connector from a machine that has never cloned this repo.

### Firewall

Anthropic's outbound traffic comes from `160.79.104.0/21`. Nothing needs
allowlisting for an open endpoint, but if a WAF or fail2ban sits in front, that
range must not be throttled — Claude's request pattern can resemble scraping.

## Versioned releases

`npm run release -- <version|major|minor|patch>` (`scripts/release.mjs`, zero
dependencies) cuts a versioned release artifact. It:

1. Bumps `package.json` and promotes the CHANGELOG `[Unreleased]` section to a
   dated heading, and redraws the signal-flow posters (`docs/signal-flow-*.svg`),
   which print the version.
2. Runs `npm run build`.
3. Zips `dist/` into **`dist-v<version>.zip`** (the deployable build).
4. Runs `npm run build:mcp` and zips the MCP server into
   **`mcp-v<version>.zip`** — see [Hosting the MCP server](#hosting-the-mcp-server).
5. Writes the release notes to `dist-v<version>.notes.md`.
6. **Prints** the exact `git` (commit / tag / push) and `gh release create …`
   commands. It never touches git or GitHub itself — nothing is published until
   you run the printed commands. `main` requires green checks (the "Required checks"
   ruleset), which the repository admin bypasses: your push goes through, and git
   says the rule was bypassed.

Both zips go on the same GitHub release. They are independent: the site can be
updated without redeploying the MCP server and vice versa.

The release build's About card reads the plain version (`1.4.0`): the build runs
before the `v1.4.0` tag exists. Any build made later, from commits past that tag,
reads e.g. `1.4.0+3.ab12cd3` — commits since the release, then the commit, and
`.dirty` if the tree had uncommitted changes ([build-id](specs/features/build-id.md)).
A CI build has no tags in its shallow checkout and also reads plain.

```bash
npm run release -- 1.4.0            # explicit version
npm run release -- minor            # or major / minor / patch
npm run release -- 1.4.0 --dry-run  # preview; write/build nothing
```

### Before a major version

A major bump is the only time backward-compatibility shims may be dropped. They
are listed here rather than in the code they live in, because the question "can
this go yet?" is only ever asked at release time. **Add a row whenever you leave
one behind; delete the row when you remove it.**

| Shim | Since | Why it exists | Safe to drop when |
| --- | --- | --- | --- |
| `websynth.session` read fallback (`state/session-autosave.ts`) | 2.9 | Sessions moved to one key per browser tab ([session-autosave](specs/features/session-autosave.md) REQ-each-tab-autosaves-to-its-own-key). The old single key is still read once so an in-progress session survives the upgrade; it is never written. | Anyone who has opened the app since 2.9 has been migrated by their first autosave. Dropping it only costs a user who has not opened it since — their unsaved session, not their saved songs. |
| Legacy sampler-clip adoption (`state/idb-clip-kv.ts` upgrade, `state/sample-autosave.ts` `LEGACY_CLIP_SESSION`) | 2.23 | Clips moved from one browser-wide store to one per tab session ([sample-persistence](specs/features/sample-persistence.md) REQ-legacy-clips-are-adopted-once). The database upgrade moves the old records under a `legacy` session, and the next restored session adopts them once. | Anyone who has opened the app since 2.23 has been upgraded. Dropping it only costs a user who has not opened it since — the audio of their last session's slots (names still restore, as a `.needs-reload` hint). |

Song *file* versions are not on this list: they are additive by design and every
version from v1 still loads with no migration step (ADR-007), so a major bump is
not a licence to stop reading them.

Flags:

| Flag | Effect |
| --- | --- |
| `--dry-run` | Preview the changes; write and build nothing. |
| `--yes`, `-y` | Skip the confirmation prompt. |
| `--skip-build` | Bump the files but skip the build + zip (e.g. `dist/` is already built). |
| `--help`, `-h` | Show usage. |

Attaching the zip to the GitHub release needs the [`gh` CLI](https://cli.github.com/)
authenticated (`gh auth status`); the printed playbook includes a manual
browser-upload fallback if you don't have it. Both `dist-v<version>.zip` and the
notes file are gitignored (`dist-v*`).

**To deploy a published release:** download `dist-v<version>.zip` from the GitHub
release, unzip it, and serve the **contents of the `dist/` folder** as the web
root (see the top of this file). The zip's `dist/` is byte-for-byte the same
build the release was cut from.
