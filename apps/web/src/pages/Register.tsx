import { useEffect, useState } from "react";
import type { AccountInfo, RegistrationLinkInfo } from "@meeting/core";
import { api } from "../lib/session.ts";
import { registerPasskey, signInWithPasskey, signOut } from "../lib/passkey.ts";

const ROLE = { chair: "chair", facilitator: "facilitator" } as const;

/**
 * A registration link (`/register#<token>`), on either host: makes an
 * account on a passkey, or adds a passkey for another device. The token stays
 * in the fragment, so it never reaches the server's logs.
 */
export function Register() {
  const [token] = useState(() => location.hash.slice(1));
  const [me, setMe] = useState<AccountInfo | null | undefined>(undefined);
  const [info, setInfo] = useState<RegistrationLinkInfo | null | undefined>(
    undefined,
  );
  const [problem, setProblem] = useState<string | null>(null);

  const load = async () => {
    setProblem(null);
    try {
      setMe(await api<AccountInfo | null>("/api/accounts/me"));
      setInfo(
        token
          ? await api<RegistrationLinkInfo>("/api/accounts/links/info", {
              body: { token },
            })
          : null,
      );
    } catch (err) {
      setInfo(null);
      setProblem((err as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const done = (next = "/meetings") => {
    history.replaceState(null, "", location.pathname);
    location.replace(next);
  };

  if (info === undefined || me === undefined)
    return <main className="page empty">Loading…</main>;
  if (!info)
    return (
      <main className="page stack-v">
        <h1>Registration link</h1>
        <p className="banner">
          {problem ??
            "This link isn't complete. Open the whole link you were sent."}
        </p>
        <p className="muted small">
          <a href="/meetings">Sign in</a> if you already have an account.
        </p>
      </main>
    );

  return (
    <main className="page stack-v">
      {info.kind === "device" ? (
        <DeviceLink info={info} me={me} token={token} onDone={done} />
      ) : (
        <InviteLink
          info={info}
          me={me}
          token={token}
          onDone={done}
          reload={load}
        />
      )}
    </main>
  );
}

function InviteLink({
  info,
  me,
  token,
  onDone,
  reload,
}: {
  info: RegistrationLinkInfo;
  me: AccountInfo | null;
  token: string;
  onDone: () => void;
  reload: () => Promise<void>;
}) {
  const [name, setName] = useState(info.name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const attempt = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const what = !info.grant
    ? null
    : info.grant.meeting
      ? `to run “${info.grant.meeting}” as ${ROLE[info.grant.role]}`
      : `as ${ROLE[info.grant.role]}`;

  if (me) {
    return (
      <>
        <h1>You're invited{what ? ` ${what}` : ""}</h1>
        <p>
          This device is signed in as <strong>{me.name}</strong>.
        </p>
        {error && <p className="error">{error}</p>}
        <button
          className="btn-primary btn-big"
          disabled={busy}
          onClick={async () => {
            if (
              await attempt(() =>
                api("/api/accounts/links/accept", { body: { token } }),
              )
            )
              onDone();
          }}
        >
          Accept as {me.name}
        </button>
        <button
          className="btn-small"
          disabled={busy}
          onClick={async () => {
            await attempt(signOut);
            await reload();
          }}
        >
          Not you? Sign out
        </button>
      </>
    );
  }

  return (
    <form
      className="stack-v"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await attempt(() => registerPasskey(token, name.trim()))) onDone();
      }}
    >
      <h1>Create your account{what ? ` ${what}` : ""}</h1>
      <p className="muted">
        Your account uses a passkey: your phone or computer's screen lock, Face
        ID or fingerprint. There's no password.
      </p>
      <label>
        Your name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="name"
          maxLength={80}
          required
          autoFocus
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="btn-primary btn-big" disabled={busy || !name.trim()}>
        {busy ? "Waiting for your passkey…" : "Create a passkey"}
      </button>
      <p className="small muted" style={{ margin: 0 }}>
        Already have an account?{" "}
        <button
          type="button"
          className="btn-link"
          disabled={busy}
          onClick={async () => {
            if (await attempt(signInWithPasskey)) await reload();
          }}
        >
          Sign in with your passkey
        </button>
        , then accept the invite.
      </p>
    </form>
  );
}

function DeviceLink({
  info,
  me,
  token,
  onDone,
}: {
  info: RegistrationLinkInfo;
  me: AccountInfo | null;
  token: string;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (me)
    return (
      <>
        <h1>Already signed in</h1>
        <p>
          This device is signed in as <strong>{me.name}</strong>. Open the link
          on the device that needs a passkey.
        </p>
        <a className="btn" href="/meetings">
          Your meetings
        </a>
      </>
    );
  return (
    <>
      <h1>Add a passkey for {info.name ?? "your account"}</h1>
      <p className="muted">
        This device gets its own passkey for your account. The link works once,
        for a few minutes.
      </p>
      {error && <p className="error">{error}</p>}
      <button
        className="btn-primary btn-big"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await registerPasskey(token);
            onDone();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Waiting for your passkey…" : "Create a passkey"}
      </button>
    </>
  );
}
