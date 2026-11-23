import { Chair } from "./pages/Chair.tsx";
import { Display } from "./pages/Display.tsx";
import { Host } from "./pages/Host.tsx";
import { Join } from "./pages/Join.tsx";
import { Meetings } from "./pages/Meetings.tsx";
import { Pair } from "./pages/Pair.tsx";
import { Recover } from "./pages/Recover.tsx";
import { Register } from "./pages/Register.tsx";
import { at, CLOUD, PAGE } from "./lib/base.ts";

/**
 * Each surface is a full page load, not a client-side route: a display left
 * running for three hours, or a phone that wakes from sleep, should always
 * come back to a clean state with nothing stale in memory.
 */
const ROUTES: Record<string, () => React.ReactNode> = {
  "/display": () => <Display />,
  "/join": () => <Join />,
  "/chair": () => <Chair />,
  "/host": () => <Host />,
  "/pair": () => <Pair />,
  "/recover": () => <Recover />,
};

/** The Cloudflare host's own pages, outside any one meeting. */
const CLOUD_ROUTES: Record<string, () => React.ReactNode> = {
  "/meetings": () => <Meetings />,
  "/register": () => <Register />,
};

export function App() {
  const page = CLOUD ? ROUTES[PAGE] : (ROUTES[PAGE] ?? CLOUD_ROUTES[PAGE]);
  if (page) return page();
  return <Home />;
}

function Home() {
  return (
    <main className="page stack-v">
      <h1>Meeting</h1>
      <a className="btn btn-primary btn-big" href={at("/join")}>
        Join the meeting
      </a>
      <a className="btn btn-big" href={at("/display")}>
        Open the display
      </a>
      <a className="btn btn-big" href={at("/chair")}>
        Officer console
      </a>
    </main>
  );
}
