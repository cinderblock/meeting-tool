import { useCallback, useEffect, useState } from "react";
import {
  formatDuration,
  type DisplayTarget,
  type HostInfo,
  type OfficerRole,
  type TunnelStatus,
} from "@meeting/core";
import { Qr } from "../components/bits.tsx";
import { api } from "../lib/session.ts";

type Pairing = Pick<
  HostInfo,
  "pairingUrl" | "localPairingUrl" | "pairingExpiresAt"
>;

/**
 * The host machine's own console. The server only answers these routes for a
 * browser on the host itself, never through the tunnel, so whoever can see this
 * page is physically at the meeting computer.
 */
export function Host() {
  const [info, setInfo] = useState<HostInfo | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [role, setRole] = useState<OfficerRole>("chair");
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const newCode = useCallback(async (r: OfficerRole) => {
    try {
      const next = await api<HostInfo>("/api/host/pairing", {
        body: { role: r },
      });
      setInfo(next);
      setPairing(next);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    newCode(role);
  }, [newCode, role]);

  // The tunnel's state changes on its own, so keep this page current.
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(
      () => api<HostInfo>("/api/host").then(setInfo, () => {}),
      2000,
    );
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
  }, []);

  // The phone link depends on the HTTPS address, which may have just appeared.
  const httpsReady = info?.joinUrl != null;
  useEffect(() => {
    if (httpsReady && pairing && !pairing.pairingUrl) newCode(role);
  }, [httpsReady, pairing, role, newCode]);

  /** Runs a host action and shows its error, if any. */
  const act = async (path: string, body: unknown = {}) => {
    try {
      setInfo(await api<HostInfo>(path, { body }));
      setActionError(null);
      return true;
    } catch (err) {
      setActionError((err as Error).message);
      return false;
    }
  };

  if (error) {
    return (
      <main className="page stack-v">
        <h1>Host console</h1>
        <p className="error">{error}</p>
        <p className="muted">
          This page only works in a browser on the meeting computer itself.
        </p>
      </main>
    );
  }
  if (!info || !pairing) return <main className="page">Loading…</main>;

  const remaining = pairing.pairingExpiresAt - now;

  return (
    <main className="page-wide" style={{ maxWidth: "72rem", margin: "0 auto" }}>
      <header className="page-header">
        <h1>Host console</h1>
        <span className="spacer" />
        {!info.screens && (
          <a className="btn" href="/display" target="_blank" rel="noreferrer">
            Open the display
          </a>
        )}
      </header>

      {actionError && (
        <p className="banner error" role="alert">
          {actionError}
        </p>
      )}

      {info.recoveryCode && (
        <section
          className="card stack-v"
          style={{ borderColor: "var(--warn)", marginBottom: "1rem" }}
        >
          <h2>Save the recovery code</h2>
          <p>
            This code re-pairs a chair device if every officer device is lost,
            or when you move the meeting to another computer. Put it in the
            chapter's password vault now. It won't be shown again.
          </p>
          <code
            style={{
              fontSize: "1.6rem",
              fontWeight: 700,
              letterSpacing: "0.05em",
              overflowWrap: "anywhere",
            }}
          >
            {info.recoveryCode}
          </code>
          <div>
            <button
              className="btn-primary"
              onClick={() => act("/api/host/recovery/ack")}
            >
              I've saved it
            </button>
          </div>
        </section>
      )}

      <div className="host-grid">
        <div className="stack-v">
          <section className="card stack-v">
            <h2>Pair an officer device</h2>
            <div className="segmented">
              {(["chair", "facilitator"] as const).map((r) => (
                <button
                  key={r}
                  aria-pressed={role === r}
                  onClick={() => setRole(r)}
                >
                  {r === "chair" ? "Chair" : "Facilitator"}
                </button>
              ))}
            </div>
            {remaining <= 0 ? (
              <p className="muted">This code expired.</p>
            ) : pairing.pairingUrl ? (
              <>
                <Qr value={pairing.pairingUrl} label="Pairing QR code" />
                <p className="small muted">
                  Scan with the officer's phone or laptop. Single use, expires
                  in{" "}
                  <span className="tabular">{formatDuration(remaining)}</span>.
                </p>
              </>
            ) : (
              <p className="small">
                Phones pair over HTTPS only, so start the public address first
                (on the right). To make <em>this</em> computer an officer device
                instead,{" "}
                <a
                  href={pairing.localPairingUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  pair this browser
                </a>
                .
              </p>
            )}
            <button onClick={() => newCode(role)}>New code</button>
            <p className="small faint">
              {role === "chair"
                ? "The chair can do everything, including editing the agenda and settings."
                : "A facilitator runs the floor: stack, timers, ELMO, votes and the display."}
            </p>
          </section>

          <section className="card">
            <header>
              <h2>Paired devices</h2>
            </header>
            {info.devices.length === 0 ? (
              <p className="empty">None yet. Pair the chair's device first.</p>
            ) : (
              <ul className="list">
                {info.devices.map((d) => (
                  <li key={d.id}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span className="person-name">{d.name}</span>{" "}
                      <span className="badge">{d.role}</span>
                      <div className="small faint">
                        Paired {new Date(d.pairedAt).toLocaleString()}
                        {d.lastSeenAt &&
                          ` · last seen ${new Date(d.lastSeenAt).toLocaleString()}`}
                      </div>
                    </span>
                    <button
                      className="btn-small btn-danger"
                      onClick={() => act(`/api/host/devices/${d.id}/revoke`)}
                    >
                      Unpair
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <div className="stack-v">
          {info.screens && <ScreensCard info={info} act={act} />}
          <PublicAddress info={info} act={act} />
          <SlackCard info={info} act={act} />
          <LayoutCard info={info} act={act} />

          <section className="card">
            <header>
              <h2>Meetings on this computer</h2>
            </header>
            <ul className="list">
              {info.meetings.map((m) => (
                <li key={m.id}>
                  <span style={{ flex: 1, minWidth: 0 }}>{m.title}</span>
                  <span className="small faint">
                    {new Date(m.createdAt).toLocaleString()}
                  </span>
                  {m.active && <span className="badge badge-good">Active</span>}
                </li>
              ))}
            </ul>
            <p
              className="small faint"
              style={{ margin: "0.5rem 0 0", overflowWrap: "anywhere" }}
            >
              Kept in <code>{info.dataDir}</code>. To move a meeting to another
              computer, copy this folder.
            </p>
          </section>

          <details className="card">
            <summary>Recovery code</summary>
            <p className="small muted">
              Lost the recovery code? Make a new one. The old one stops working.
            </p>
            <button
              className="btn-danger"
              onClick={() => act("/api/host/recovery/rotate")}
            >
              Replace the recovery code
            </button>
          </details>
        </div>
      </div>
    </main>
  );
}

type Act = (path: string, body?: unknown) => Promise<boolean>;

const STATE_LABELS: Record<TunnelStatus["state"], [string, string]> = {
  stopped: ["Off", ""],
  starting: ["Connecting…", "badge-warn"],
  connected: ["Connected", "badge-good"],
  error: ["Problem", "badge-bad"],
};

/**
 * The meeting's HTTPS address: what phones are sent to, in the room and
 * online. Either fixed (`--public-url`) or a cloudflared tunnel this
 * computer runs.
 */
function PublicAddress({ info, act }: { info: HostInfo; act: Act }) {
  const t = info.tunnel;
  const [hostname, setHostname] = useState(t.hostname ?? "");
  const [token, setToken] = useState("");
  const [state, tone] = STATE_LABELS[t.state];
  const outdated =
    t.binary?.version && t.latest && t.binary.version !== t.latest;

  return (
    <section className="card stack-v">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Public address</h2>
        {info.publicSource !== "fixed" && (
          <span className={`badge ${tone}`}>{state}</span>
        )}
      </header>

      {info.joinUrl ? (
        <div>
          Members join at{" "}
          <a
            href={info.joinUrl}
            target="_blank"
            rel="noreferrer"
            style={{ overflowWrap: "anywhere" }}
          >
            {info.joinUrl}
          </a>
          {info.insecureLan && !info.joinUrl.startsWith("https:") && (
            <div className="small error">
              Plain HTTP (--insecure-lan): for development only.
            </div>
          )}
        </div>
      ) : (
        <p className="banner" style={{ margin: 0 }}>
          No HTTPS address yet, so the display shows no join code. Phones are
          only ever sent to HTTPS. Start a tunnel below.
        </p>
      )}

      {info.publicSource === "fixed" ? (
        <p className="small muted" style={{ margin: 0 }}>
          Set with <code>--public-url</code>. The tunnel controls below aren't
          used.
        </p>
      ) : (
        <>
          <div className="row small">
            {t.binary ? (
              <span style={{ flex: 1, minWidth: 0 }}>
                cloudflared {t.binary.version ?? "(unknown version)"}{" "}
                <span className="faint">
                  {t.binary.managed
                    ? "· managed copy"
                    : "· installed on this computer"}
                </span>
              </span>
            ) : (
              <span style={{ flex: 1 }}>cloudflared isn't installed.</span>
            )}
            {t.installing ? (
              <span className="faint">Downloading…</span>
            ) : !t.binary || outdated ? (
              <button
                className="btn-small btn-primary"
                onClick={() => act("/api/host/tunnel/install")}
              >
                {t.binary ? `Update to ${t.latest}` : "Download cloudflared"}
              </button>
            ) : (
              <button
                className="btn-small"
                onClick={() => act("/api/host/tunnel/check")}
              >
                {t.latest ? "Up to date" : "Check for updates"}
              </button>
            )}
          </div>

          {t.mode !== "off" ? (
            <div className="stack-v" style={{ gap: "0.4rem" }}>
              <div className="row">
                <span style={{ flex: 1, minWidth: 0 }}>
                  {t.mode === "quick" ? "Quick tunnel" : "Named tunnel"}
                  {t.url && (
                    <>
                      {" "}
                      ·{" "}
                      <a
                        href={t.url}
                        target="_blank"
                        rel="noreferrer"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {t.url}
                      </a>
                    </>
                  )}
                </span>
                <button
                  className="btn-small btn-danger"
                  onClick={() => act("/api/host/tunnel/stop")}
                >
                  Stop
                </button>
              </div>
              {t.error && <div className="small error">{t.error}</div>}
            </div>
          ) : (
            <div className="stack-v" style={{ gap: "0.5rem" }}>
              <div className="row">
                <button
                  className="btn-primary"
                  disabled={!t.binary}
                  onClick={() =>
                    act("/api/host/tunnel/start", { mode: "quick" })
                  }
                >
                  Start a quick tunnel
                </button>
                <span className="small faint" style={{ flex: 1, minWidth: 0 }}>
                  No account needed. A random trycloudflare.com address that
                  changes each time it starts.
                </span>
              </div>
              <details>
                <summary>Named tunnel (a fixed address)</summary>
                <form
                  className="stack-v"
                  style={{ marginTop: "0.5rem", gap: "0.5rem" }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (
                      await act("/api/host/tunnel/named", {
                        hostname,
                        ...(token.trim() ? { token: token.trim() } : {}),
                      })
                    )
                      setToken("");
                  }}
                >
                  <p className="small muted" style={{ margin: 0 }}>
                    Create the tunnel in Cloudflare first (Zero Trust → Networks
                    → Tunnels), with a public hostname pointing to{" "}
                    <code>http://localhost:7790</code>. Paste its token here.
                    The token is stored on this computer.
                  </p>
                  <label>
                    Hostname
                    <input
                      value={hostname}
                      onChange={(e) => setHostname(e.target.value)}
                      placeholder="meeting.example.org"
                    />
                  </label>
                  <label>
                    Tunnel token{" "}
                    {t.hasToken && (
                      <span className="faint small">
                        (saved; blank keeps it)
                      </span>
                    )}
                    <input
                      type="password"
                      value={token}
                      onChange={(e) => setToken(e.target.value)}
                      autoComplete="off"
                    />
                  </label>
                  <div className="row">
                    <button disabled={!hostname.trim()}>Save</button>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!t.binary || !t.hasToken || !t.hostname}
                      onClick={() =>
                        act("/api/host/tunnel/start", { mode: "named" })
                      }
                    >
                      Start the named tunnel
                    </button>
                  </div>
                </form>
              </details>
            </div>
          )}
          {t.log.length > 0 && (
            <details>
              <summary className="small">cloudflared output</summary>
              <pre className="log">{t.log.join("\n")}</pre>
            </details>
          )}
        </>
      )}

      {info.insecureLan && info.lanUrls.length > 0 && (
        <div className="small muted">
          On this network (plain HTTP): {info.lanUrls.join(" · ")}
        </div>
      )}
    </section>
  );
}

const sameTarget = (a: DisplayTarget, b: DisplayTarget) =>
  JSON.stringify(a) === JSON.stringify(b);

/** Where the display goes. Only in the desktop app, which owns the windows. */
function ScreensCard({ info, act }: { info: HostInfo; act: Act }) {
  const { monitors, showing } = info.screens!;
  const choices: { target: DisplayTarget; label: string; detail: string }[] = [
    ...monitors.map((m, i) => ({
      target: { monitor: m.id },
      label: `Screen ${i + 1}`,
      detail: `${m.width}×${m.height}${m.primary ? " · main" : ""}`,
    })),
    { target: "window" as const, label: "Window", detail: "for Zoom" },
    { target: null, label: "Off", detail: "" },
  ];
  const fullscreen = showing !== null && showing !== "window";
  return (
    <section className="card stack-v">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>The display</h2>
      </header>
      <div className="choices" role="group" aria-label="Show the display on">
        {choices.map((c) => (
          <button
            key={c.label}
            aria-pressed={sameTarget(showing, c.target)}
            onClick={() => act("/api/host/screens", { target: c.target })}
          >
            {c.label}
            {c.detail && <span className="small">{c.detail}</span>}
          </button>
        ))}
      </div>
      <p className="small faint" style={{ margin: 0 }}>
        {fullscreen
          ? "Fullscreen. Press Esc on the display to put it in a window."
          : "Screens are numbered left to right. A window suits sharing on Zoom, or a laptop with one screen."}
      </p>
    </section>
  );
}

function SlackCard({ info, act }: { info: HostInfo; act: Act }) {
  const [url, setUrl] = useState("");
  const last = info.slack.last;
  return (
    <details className="card">
      <summary>
        Slack{" "}
        <span className="faint small">
          {info.slack.configured ? "· vote results are posted" : "· not set up"}
        </span>
      </summary>
      <div className="stack-v" style={{ marginTop: "0.6rem" }}>
        <p className="small muted" style={{ margin: 0 }}>
          A Slack admin creates an incoming webhook for the channel and pastes
          its address here. Results (the question and the totals, never names)
          are posted when a vote closes.
        </p>
        <form
          className="row"
          style={{ flexWrap: "nowrap" }}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await act("/api/host/slack", { webhookUrl: url })) setUrl("");
          }}
        >
          <input
            type="password"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={
              info.slack.configured
                ? "Saved. Paste a new one to replace it."
                : "https://hooks.slack.com/services/…"
            }
            autoComplete="off"
          />
          <button disabled={!url.trim()}>Save</button>
        </form>
        {info.slack.configured && (
          <div className="row">
            <button onClick={() => act("/api/host/slack/test")}>
              Send a test message
            </button>
            <button
              className="btn-danger"
              onClick={() => act("/api/host/slack", { webhookUrl: null })}
            >
              Remove
            </button>
          </div>
        )}
        {last && (
          <div className={`small ${last.ok ? "muted" : "error"}`}>
            {last.ok ? "Posted" : "Failed"}: {last.what} at{" "}
            {new Date(last.at).toLocaleTimeString()}
            {last.error && ` (${last.error})`}
          </div>
        )}
      </div>
    </details>
  );
}

/** Text that didn't fit on someone's screen, as their browser reported it. */
function LayoutCard({ info, act }: { info: HostInfo; act: Act }) {
  if (info.layout.length === 0) return null;
  return (
    <section className="card stack-v" style={{ borderColor: "var(--warn)" }}>
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>Text that doesn't fit</h2>
        <button
          className="btn-small"
          onClick={() => act("/api/host/layout/clear")}
        >
          Clear
        </button>
      </header>
      <p className="small muted" style={{ margin: 0 }}>
        Screens reported text that's cut off or overflowing. Usually a long name
        or motion; worth a look on the display itself.
      </p>
      <ul className="list">
        {info.layout.map((r) => (
          <li
            key={`${r.page}|${r.viewport}|${r.at}`}
            style={{ alignItems: "flex-start" }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              <strong>{r.page}</strong>{" "}
              <span className="faint small">
                {r.viewport} · {r.clients} screen{r.clients === 1 ? "" : "s"} ·{" "}
                {new Date(r.at).toLocaleTimeString()}
              </span>
              <ul
                className="small"
                style={{ margin: "0.2rem 0 0", paddingLeft: "1.1rem" }}
              >
                {r.issues.map((i, n) => (
                  <li key={n} style={{ overflowWrap: "anywhere" }}>
                    {i.kind} by {Math.round(i.overBy)}px
                    {i.text && <> · “{i.text}”</>}{" "}
                    <code className="faint">{i.where}</code>
                  </li>
                ))}
              </ul>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
