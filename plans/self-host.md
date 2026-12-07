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
- Image: GHCR `ghcr.io/cinderblock/meeting-tool`, native amd64 and arm64 builds in the
  public repo's Actions, the compiled binary on distroless, provenance and SBOM
  attestations, `/data` volume, Caddy compose example, nginx snippet (proposed
  2026-12-06, approved with the order above).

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

- Multi-stage `Dockerfile`: Bun builds the web app and compiles the server for the
  build machine's architecture; the result runs on distroless `cc`, as non-root, with
  `/data` as a volume, `--host 0.0.0.0`, the managed tunnel off.
- `meeting-server health` subcommand for the image's `HEALTHCHECK` (no shell or curl
  in distroless).
- Workflow: on pushes to `master` (`edge`) and `v*` tags (`1.2.3`, `1.2`, `latest`);
  one native job per architecture pushing by digest, then a job that merges the
  manifest list and attests it.

## Steps

1. [ ] `packages/accounts`, the Cloudflare host moved onto it, routes renamed to
       `/api/accounts`; the web app follows. Cloud smoke test passes.
2. [ ] Server: schema, migration, auth, routes, `/api/pair` with accounts, device
       revocation, the `invite` command. Tests.
3. [ ] Web: the account page and the officer console's sign-in work on the server.
4. [ ] Trusted proxies and `/health`. Tests.
5. [ ] Dockerfile, compose example with Caddy, nginx snippet, README.
6. [ ] Image workflow; first run on `master`.

## Findings

## Things not to do

- Don't deploy the Cloudflare host from this branch without the user's yes.
- Don't commit a real hostname or secret in the compose example.
