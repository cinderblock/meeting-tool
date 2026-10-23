// Bundled into each page under test, so the test runs exactly the check the
// app runs live.
import { findLayoutIssues } from "../src/lib/layoutCheck.ts";

(
  globalThis as { findLayoutIssues?: typeof findLayoutIssues }
).findLayoutIssues = findLayoutIssues;
