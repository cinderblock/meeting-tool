import { Chair } from "./pages/Chair.tsx";
import { Display } from "./pages/Display.tsx";
import { Host } from "./pages/Host.tsx";
import { Join } from "./pages/Join.tsx";
import { Pair } from "./pages/Pair.tsx";
import { Recover } from "./pages/Recover.tsx";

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

export function App() {
  const path = location.pathname.replace(/\/+$/, "") || "/";
  const page = ROUTES[path];
  if (page) return page();
  return <Home />;
}

function Home() {
  return (
    <main className="page stack-v">
      <h1>Meeting</h1>
      <a className="btn btn-primary btn-big" href="/join">
        Join the meeting
      </a>
      <a className="btn btn-big" href="/display">
        Open the display
      </a>
      <a className="btn btn-big" href="/chair">
        Officer console
      </a>
    </main>
  );
}
