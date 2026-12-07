# Self-hosting: passkeys on the server, and a container image

Goal: an organization runs the meeting tool on its own server, behind nginx or Caddy with
a Let's Encrypt certificate, from a published container image, with the same passkey
accounts as the Cloudflare host.

Worktree: `C:\Users\camer\git\svdsa\meeting-tool-selfhost`, branch `self-host`.

## Decisions already made

- Self-hosting is first class; the server supports passkeys; deployed behind
  nginx/Caddy with a Let's Encrypt certificate; publish container images (user,
  2026-12-06). Order: passkeys in the server, then trusted proxy, first-officer
  bootstrap and `/health`, then the image and its workflow (user, 2026-12-06: "yes").
- Registration links and passkeys, no passwords, no email (user, 2026-11-22).
- Image: GHCR `ghcr.io/cinderblock/meeting-tool`, amd64 and arm64 built in the public
  repo's Actions, the compiled binary on distroless, provenance and SBOM attestations,
  `/data` volume, Caddy compose example, nginx snippet (proposed 2026-12-06, approved
  with the order above). Built by cross-compiling on one runner rather than the
  proposed native job per architecture: same result, no merge job (see Findings).

## Design

### Accounts on the server

- **On only with a fixed public address** (`--public-url`). A passkey is bound to the
  hostname; a quick tunnel's changes on every start, so the laptop-with-a-tunnel mode
  keeps device pairing (the host console, the recovery code). That's a different
  deployment, not a fallback.
- **Officers are server-wide**, not per meeting: the server runs one organization's
  meetings one at a time, and officer devices already outlive a meeting.
- **Shared code, `packages/accounts`**: better-auth's generated tables and
  `createPasskeyAuth()` (the passkey plugin in passkey-first mode, the registration
  context, the link checks). The seam is a `LinkStore` (open, use, apply grant); the
  Cloudflare host implements it on D1 and its meeting-scoped tables, the server on
  `bun:sqlite` and its server-wide ones. Both use Drizzle's SQLite dialect.
- **Same account API on both hosts**, `/api/accounts/...` (the Cloudflare host's
  `/api/cloud/...` renamed): `me`, `me/device-link`, `links/info`,
  `links/passkey-options`, `links/accept`, `meetings`, and the officers and invites of
  a meeting. On the server the officer list is server-wide and `meetings` lists the
  active meeting.
- **Server tables** in `host.sqlite`: better-auth's, `officer` (account, role),
  `registration_link` (no meeting). The SQL comes from drizzle-kit and is imported as
  text into HostDb's migration list, so the compiled binary carries it.
- **Officer devices from accounts**: `POST /api/pair` with a session and no code gives
  the device an officer token, recorded as a device linked to the account; removing
  an officer or changing their role revokes those devices.
- **The auth secret** is generated on first start and kept in `host.sqlite` (it signs
  session cookies for this server only).
- **First officer**: `meeting-server invite --role chair [--name ...]` prints a
  registration link (in a container: `docker exec`). It's also how a locked-out
  officer gets back in (`--device-for <name>` later if needed).

### Behind a proxy

- `--trusted-proxy <address or CIDR, ...>`: requests from these addresses are treated
  like loopback ones for proxy headers (visitor address, scheme). Today only loopback
  is trusted, and anything else is refused or redirected, so a proxy in another
  container couldn't reach the app at all.
- `/health`: 200 with `{ ok: true }` once the database answers; served to anyone,
  before the HTTPS redirect.

### Container

- Multi-stage `Dockerfile`: the build stage runs on the builder's platform, builds the
  web app and cross-compiles the server for each target (`linux-x64-baseline`, so
  CPUs without AVX2 work, and `linux-arm64`); the result runs on
  `gcr.io/distroless/cc-debian13:nonroot` with `/data` as a volume and
  `MEETING_HOST=0.0.0.0`. The tunnel only starts from the host console, which no one
  can reach in a container.
- `meeting-server health` subcommand for the image's `HEALTHCHECK` (no shell or curl
  in distroless).
- Workflow (`.github/workflows/image.yml`): pushes to `master` give `edge`, `v*` tags
  give `1.2.3`, `1.2`, `1` (not for `0.x`) and `latest`; pull requests touching the
  image build it without pushing. One job, both platforms, GHA cache, buildx
  provenance and SBOM, then `actions/attest@v4` (the `attest-build-provenance`
  README says new setups should use it).

## Steps

1. [x] `packages/accounts`, the Cloudflare host moved onto it, routes renamed to
       `/api/accounts`; the web app follows. Cloud smoke test passes.
2. [x] Server: schema, migration, auth, routes, `/api/pair` with accounts, device
       revocation, the `invite` command. Tests.
3. [x] Web: the account page and the officer console's sign-in work on the server.
4. [x] Trusted proxies and `/health`. Tests.
5. [x] Dockerfile, compose example with Caddy, nginx snippet, README.
6. [x] Image workflow: first run on `master` 445b95d passed (2026-12-06 11:37 PM PST);
       the GHCR package is public and linked to the repo, `edge` has amd64 and arm64,
       an anonymous pull runs, `gh attestation verify` passes. `v0.1.0` tagged on
       22af4f7: `0.1.0`, `0.1` and `latest` published, and `latest` reports
       `meeting-server v0.1.0`.
7. [x] Gemini review of the README's new self-hosting section (public-facing copy):
       applied (when to trust a proxy, run-from-folder, TZ, UDP 443, what /data holds,
       the operator commands in Docker, the options table).
8. [x] Merged into `master` (445b95d) and pushed; the Cloudflare host redeployed with
       the `/api/accounts` routes (version `d318f9c6`), with the user's yes.

## Findings

- No Docker on noook or in its WSL. sentinel (Docker 29.1.3, buildx 0.35) builds the
  image; the repo is public, so that needs no ask. Both platforms built; amd64 ran:
  healthy, `invite` and `accounts` work through `docker exec`, direct requests get a
  308 to the public URL. The arm64 image holds an aarch64 binary (sentinel has no
  QEMU to run it). Image ~306 MB in the store for both platforms; the binary is
  ~128 MB.
- The Caddy compose example works end to end on sentinel (with `meeting.localhost`
  and an `!override` of the ports): `/api/public` 200, `/api/accounts/me` 200,
  `/ws` upgrades (101).
- A port published to `127.0.0.1` reaches the container from the bridge gateway
  (172.17.0.1), not loopback, so the nginx-on-the-host setup must trust that address.
  Checked on sentinel: with `MEETING_TRUSTED_PROXIES=172.17.0.1` it answers 200.
- `bun install --filter @meeting/web --filter @meeting/server --ignore-scripts` is
  enough for the image (no dependency has trusted lifecycle scripts); the fonts are
  fetched with `bun run fonts`, which works under Bun on Linux (the Node requirement
  is a Windows TLS problem).
- Rate limiting now keys on the last `X-Forwarded-For` entry before
  `CF-Connecting-IP`: behind Caddy or nginx, a visitor could send their own
  `CF-Connecting-IP`.
- Drizzle's prepared statements keep `bun:sqlite` open after `close()` until
  collected; on Windows that blocks deleting the file (EBUSY). `HostDb.close()` calls
  `Bun.gc(true)`.

## Things not to do

- Don't deploy the Cloudflare host from this branch without the user's yes.
- Don't commit a real hostname or secret in the compose example.
