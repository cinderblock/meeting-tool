import { useCallback, useEffect, useState } from "react";
import { formatDuration, type HostInfo, type OfficerRole } from "@meeting/core";
import { Qr } from "../components/bits.tsx";
import { api } from "../lib/session.ts";

/**
 * The host machine's own console. The server only answers these routes for a
 * browser on the host itself, never through the tunnel, so whoever can see this
 * page is physically at the meeting computer.
 */
export function Host() {
  const [info, setInfo] = useState<HostInfo | null>(null);
  const [role, setRole] = useState<OfficerRole>("chair");
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());

  const newCode = useCallback(async (r: OfficerRole) => {
    try {
      setInfo(await api<HostInfo>("/api/host/pairing", { body: { role: r } }));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    newCode(role);
  }, [newCode, role]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const refresh = async () =>
    setInfo({
      ...(await api<HostInfo>("/api/host")),
      pairingUrl: info?.pairingUrl ?? "",
      pairingExpiresAt: info?.pairingExpiresAt ?? 0,
    });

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
  if (!info) return <main className="page">Loading…</main>;

  const remaining = info.pairingExpiresAt - now;

  return (
    <main className="page-wide" style={{ maxWidth: "70rem", margin: "0 auto" }}>
      <header className="page-header">
        <h1>Host console</h1>
        <span className="spacer" />
        <a className="btn" href="/display" target="_blank" rel="noreferrer">
          Open the display
        </a>
      </header>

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
            }}
          >
            {info.recoveryCode}
          </code>
          <div>
            <button
              className="btn-primary"
              onClick={async () => {
                await api("/api/host/recovery/ack", { body: {} });
                await refresh();
              }}
            >
              I've saved it
            </button>
          </div>
        </section>
      )}

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 22rem) 1fr",
          gap: "1rem",
        }}
      >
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
          {remaining > 0 ? (
            <>
              <Qr value={info.pairingUrl} label="Pairing QR code" />
              <p className="small muted">
                Scan with the officer's phone or laptop. Single use, expires in{" "}
                <span className="tabular">{formatDuration(remaining)}</span>.
              </p>
            </>
          ) : (
            <p className="muted">This code expired.</p>
          )}
          <button onClick={() => newCode(role)}>New code</button>
          <p className="small faint">
            {role === "chair"
              ? "The chair can do everything, including editing the agenda and settings."
              : "A facilitator runs the floor: stack, timers, ELMO and the display."}
          </p>
        </section>

        <div className="stack-v">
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
                    <span style={{ flex: 1 }}>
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
                      onClick={async () => {
                        await api(`/api/host/devices/${d.id}/revoke`, {
                          body: {},
                        });
                        await refresh();
                      }}
                    >
                      Unpair
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card stack-v">
            <h2>Addresses</h2>
            <div>
              Members join at <a href={info.joinUrl}>{info.joinUrl}</a>
            </div>
            {info.lanUrls.length > 0 && (
              <div className="small muted">
                On this network: {info.lanUrls.join(" · ")}
                <div className="faint">
                  Many venue Wi-Fi networks block phones from reaching other
                  devices. If phones can't connect, use the public address.
                </div>
              </div>
            )}
          </section>

          <section className="card">
            <header>
              <h2>Meetings on this computer</h2>
            </header>
            <ul className="list">
              {info.meetings.map((m) => (
                <li key={m.id}>
                  <span style={{ flex: 1 }}>{m.title}</span>
                  <span className="small faint">
                    {new Date(m.createdAt).toLocaleString()}
                  </span>
                  {m.active && <span className="badge badge-good">Active</span>}
                </li>
              ))}
            </ul>
          </section>

          <details className="card">
            <summary>Recovery code</summary>
            <p className="small muted">
              Lost the recovery code? Make a new one. The old one stops working.
            </p>
            <button
              className="btn-danger"
              onClick={async () => {
                await api("/api/host/recovery/rotate", { body: {} });
                await refresh();
              }}
            >
              Replace the recovery code
            </button>
          </details>
        </div>
      </div>
    </main>
  );
}
