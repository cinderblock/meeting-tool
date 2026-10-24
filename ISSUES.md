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
