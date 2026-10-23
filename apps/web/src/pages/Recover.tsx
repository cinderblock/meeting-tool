import { useState } from "react";
import type { RecoverResponse } from "@meeting/core";
import { api } from "../lib/session.ts";
import { PairForm } from "./Pair.tsx";

/**
 * For when every officer device is lost or the meeting moved computers: the
 * recovery code from first setup mints a fresh chair pairing code.
 */
export function Recover() {
  const [code, setCode] = useState("");
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await api<RecoverResponse>("/api/recover", {
        body: { recoveryCode: code },
      });
      setPairingCode(res.pairingCode);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="page stack-v">
      <h1>Recover chair access</h1>
      {pairingCode ? (
        <PairForm
          code={pairingCode}
          onPaired={() => (location.href = "/chair")}
        />
      ) : (
        <form className="stack-v" onSubmit={submit}>
          <p className="muted">
            Enter the recovery code that was shown when this meeting computer
            was first set up. It should be in the chapter's password vault.
          </p>
          <label>
            Recovery code
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXXX-XXXXX-XXXXX-XXXXX"
              autoComplete="off"
              spellCheck={false}
              required
            />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn-primary btn-big">Continue</button>
        </form>
      )}
    </main>
  );
}
