import { useState } from "react";
import type { PairResponse } from "@meeting/core";
import { api, useToken } from "../lib/session.ts";

/** Guesses a friendly default device name from the browser. */
function defaultDeviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone|iPad/.test(ua)
    ? "iPhone/iPad"
    : /Android/.test(ua)
      ? "Android"
      : /Mac/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : "Device";
  return `${os} (${new Date().toLocaleDateString()})`;
}

/**
 * Turns a one-time pairing code into an officer session for this device. The
 * code arrives in the URL fragment (`#code=`), which browsers never send to the
 * server, so it can't leak through logs or the tunnel.
 */
export function PairForm({
  code,
  onPaired,
}: {
  code: string;
  onPaired: () => void;
}) {
  const [, setToken] = useToken("officer");
  const [name, setName] = useState(defaultDeviceName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<PairResponse>("/api/pair", {
        body: { code, deviceName: name },
      });
      setToken(res.token);
      onPaired();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack-v" onSubmit={submit}>
      <label>
        Name this device
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          required
        />
      </label>
      <p className="small muted">
        Officers' actions are recorded under the device's name, so make it
        recognisable.
      </p>
      {error && <p className="error">{error}</p>}
      <button className="btn-primary btn-big" disabled={busy || !name.trim()}>
        Pair as an officer device
      </button>
    </form>
  );
}

export function Pair() {
  const code = new URLSearchParams(location.hash.slice(1)).get("code");
  return (
    <main className="page stack-v">
      <h1>Pair this device</h1>
      {code ? (
        <PairForm
          code={code}
          onPaired={() => {
            history.replaceState(null, "", "/pair");
            location.href = "/chair";
          }}
        />
      ) : (
        <p className="muted">
          This link is missing its pairing code. Scan the QR code on the host
          computer's <code>/host</code> page again.
        </p>
      )}
    </main>
  );
}
