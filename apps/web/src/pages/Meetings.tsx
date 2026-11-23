import { useEffect, useState } from "react";
import type {
  CloudAccount,
  CloudMeeting,
  CloudOfficer,
  OfficerRole,
} from "@meeting/core";
import { confirmTwice, Segmented, useToast } from "../components/bits.tsx";
import { api } from "../lib/session.ts";

/** Only a path on this site: never send someone off to another one after sign-in. */
function nextPath(): string | null {
  const next = new URLSearchParams(location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

/**
 * The Cloudflare host's front page: sign in, then your meetings. Each meeting
 * links to its officer console, display and join page, and its chairs choose
 * who else may run it.
 */
export function Meetings() {
  const [me, setMe] = useState<CloudAccount | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [toast] = useToast();

  useEffect(() => {
    api<CloudAccount | null>("/api/cloud/me").then(
      (account) => {
        const next = nextPath();
        if (account && next) location.replace(next);
        else setMe(account);
      },
      () =>
        setProblem(
          "This page is for the hosted version. On a meeting computer, open /chair instead.",
        ),
    );
  }, []);

  if (problem) return <main className="page banner">{problem}</main>;
  if (me === undefined) return <main className="page empty">Loading…</main>;
  return (
    <main className="page stack-v">
      {me ? <MeetingList me={me} /> : <SignIn />}
      {toast}
    </main>
  );
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (sent) {
    return (
      <>
        <h1>Check your email</h1>
        <p>
          We sent a sign-in link to <strong>{email}</strong>. Open it on this
          device.
        </p>
        <button className="btn-small" onClick={() => setSent(false)}>
          Use a different email
        </button>
      </>
    );
  }
  return (
    <form
      className="stack-v"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          await authCall("/api/auth/sign-in/magic-link", {
            email,
            callbackURL: nextPath() ?? "/meetings",
          });
          setSent(true);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h1>Sign in</h1>
      <p className="muted">
        We'll email you a link. Members sign in to join a meeting; officers to
        run one.
      </p>
      <label>
        Email
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          required
          autoFocus
        />
      </label>
      {error && <p className="error">{error}</p>}
      <button className="btn-primary" disabled={busy}>
        {busy ? "Sending…" : "Email me a sign-in link"}
      </button>
    </form>
  );
}

/** better-auth's endpoints answer errors as `{ message }`, not `{ error }`. */
async function authCall(path: string, body: unknown) {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(data.message ?? `Request failed (${res.status})`);
  }
}

function MeetingList({ me }: { me: CloudAccount }) {
  const [meetings, setMeetings] = useState<CloudMeeting[] | null>(null);
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api<CloudMeeting[]>("/api/cloud/meetings").then(setMeetings, (err) =>
      setError((err as Error).message),
    );
  useEffect(() => {
    void load();
  }, []);

  return (
    <>
      <header className="row">
        <h1 style={{ flex: 1 }}>Meetings</h1>
        <span className="small muted">{me.email}</span>
        <button
          className="btn-small"
          onClick={async () => {
            await authCall("/api/auth/sign-out", {});
            location.reload();
          }}
        >
          Sign out
        </button>
      </header>
      {error && <p className="error">{error}</p>}
      {meetings?.length === 0 && (
        <p className="muted">
          You don't run any meetings yet. To join one as a member, open the link
          its chair shared.
        </p>
      )}
      {meetings?.map((m) => (
        <MeetingCard key={m.id} meeting={m} me={me} />
      ))}
      <form
        className="card stack-v"
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api("/api/cloud/meetings", { body: { title } });
            setTitle("");
            await load();
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <label>
          New meeting
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="General meeting, November"
            maxLength={80}
            required
          />
        </label>
        <button className="btn-primary">Create meeting</button>
        <p className="small faint" style={{ margin: 0 }}>
          You'll be its chair.
        </p>
      </form>
    </>
  );
}

function MeetingCard({
  meeting,
  me,
}: {
  meeting: CloudMeeting;
  me: CloudAccount;
}) {
  const base = `/m/${meeting.id}`;
  const joinUrl = `${location.origin}${base}/join`;
  return (
    <section className="card stack-v">
      <header style={{ marginBottom: 0 }}>
        <h2 style={{ flex: 1 }}>{meeting.title}</h2>
        <span className="small muted">
          {meeting.role === "chair" ? "Chair" : "Facilitator"}
        </span>
      </header>
      <div className="row">
        <a className="btn btn-primary" href={`${base}/chair`}>
          Officer console
        </a>
        <a
          className="btn"
          href={`${base}/display`}
          target="_blank"
          rel="noreferrer"
        >
          Display
        </a>
        <a className="btn" href={`${base}/join`}>
          Join as a member
        </a>
      </div>
      <span className="small muted">
        Members join at <code>{joinUrl}</code>
      </span>
      {meeting.role === "chair" && <Officers meetingId={meeting.id} me={me} />}
    </section>
  );
}

const ROLE_OPTIONS = [
  ["facilitator", "Facilitator"],
  ["chair", "Chair"],
] as const;

/** Who may open this meeting's officer console, by account email. */
function Officers({ meetingId, me }: { meetingId: string; me: CloudAccount }) {
  const [officers, setOfficers] = useState<CloudOfficer[] | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OfficerRole>("facilitator");
  const [error, setError] = useState<string | null>(null);
  const path = `/api/cloud/meetings/${meetingId}/officers`;
  const call = async (method: string, body?: unknown) => {
    setError(null);
    try {
      setOfficers(await api<CloudOfficer[]>(path, { method, body }));
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  };
  return (
    <details
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open && !officers)
          void call("GET");
      }}
    >
      <summary className="small">Officers</summary>
      <ul className="list">
        {officers?.map((o) => (
          <li key={o.email}>
            <span style={{ flex: 1, minWidth: 0 }}>{o.email}</span>
            <span className="small muted">
              {o.role === "chair" ? "Chair" : "Facilitator"}
            </span>
            {o.email !== me.email && (
              <button
                className="btn-small btn-danger"
                onClick={() => {
                  if (confirmTwice(`Remove ${o.email} as an officer?`))
                    void call("DELETE", { email: o.email });
                }}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      <form
        className="stack-v"
        style={{ gap: "0.4rem", marginTop: "0.5rem" }}
        onSubmit={async (e) => {
          e.preventDefault();
          if (await call("POST", { email, role })) setEmail("");
        }}
      >
        <label>
          Add an officer by email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <Segmented
          label="Role"
          value={role}
          onChange={setRole}
          options={ROLE_OPTIONS}
        />
        {error && <p className="error">{error}</p>}
        <button>Add officer</button>
        <p className="small faint" style={{ margin: 0 }}>
          They sign in with that email, then open the officer console.
        </p>
      </form>
    </details>
  );
}
