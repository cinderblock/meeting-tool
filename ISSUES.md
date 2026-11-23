# Issues

Side issues found while working on something else. Each is just enough to start on;
claim one (`in progress — <thread/branch>`) before working on it.

## Live layout reports flag the display before it has finished fitting

During `bun run test:layout` (2026-10-24), the server logged live reports such as
`Layout: clipped on display/standard at 1920×1080: … section.d-panel.d-speaker "Online"
(+75px)` and `display/vote … d-roll-call "Ivo" (+38px)`, while the test's own check of
the same page a moment later found nothing. Probably the live check (first run 250 ms
after load, `apps/web/src/lib/layout.ts`) measures before `useShrinkToFit` /
`useFitCount` settle. Why it matters: the host console would show cropping that isn't
there, which teaches people to ignore it. Check whether the reports clear themselves
and, if not, delay or re-run the live check after fitting.

## `bun run fmt:check` fails on a fresh Windows checkout

In a new worktree on Windows (2026-11-22, `core.autocrlf=true`), `oxfmt --check .` reports
95 files, including untouched ones such as `packages/core/src/types.ts`, because the checkout
has CRLF line endings and oxfmt writes LF (its `endOfLine` has no `auto`). Reproduce:
`git worktree add`, then `bun install && bun run fmt:check`. It matters because
`bun run check` fails before it reaches the tests, on any fresh Windows clone.

## Bun's fetch can't reach github.com from this machine

`fetch("https://github.com/")` fails in Bun 1.4.4 and 1.4.5 with
`EPROTO: The TLS handshake failed` (2026-11-22, Windows 11 on noook), while Node 26
and curl reach it and Bun reaches `raw.githubusercontent.com`. Reproduce:
`bun -e "await fetch('https://github.com/')"`. It matters because the server downloads
cloudflared from GitHub releases with Bun's fetch (`apps/server/src/tunnel.ts`), so the
host console's "download cloudflared" would fail here too. The PPTX font fetcher runs under
Node for this reason.
