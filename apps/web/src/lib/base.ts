/**
 * Where this meeting's pages, API and socket live. The server hosts one
 * meeting at the root (`/chair`, `/api/join`, `/ws`); the Cloudflare host
 * (`apps/cloud`) hosts many, each under `/m/<id>/` with the same paths below
 * that. Everything else in the web app is the same on both.
 */
export const BASE = location.pathname.match(/^\/m\/[^/]+/)?.[0] ?? "";

/** True on the Cloudflare host, where accounts replace pairing. */
export const CLOUD = BASE !== "";

/** The page within the meeting: `/chair`, `/join`, `/display`… */
export const PAGE =
  location.pathname.slice(BASE.length).replace(/\/+$/, "") || "/";

/** A path in this meeting: `at("/display")`. */
export const at = (path: string) => `${BASE}${path}`;
