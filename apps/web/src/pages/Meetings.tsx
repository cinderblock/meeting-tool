import { useEffect, useState } from "react";
import type {
  AccountInfo,
  AccountMeeting,
  AccountMeetings,
  IssuedLink,
  OfficerList,
  OfficerRole,
} from "@meeting/core";
import {
  confirmTwice,
  Handout,
  Segmented,
  useToast,
} from "../components/bits.tsx";
import { signInWithPasskey, signOut } from "../lib/passkey.ts";
import { api } from "../lib/session.ts";

/** Only a path on this site: never send someone off to another one after sign-in. */
function nextPath(): string | null {
  const next = new URLSearchParams(location.search).get("next");
  return next && next.startsWith("/") && !next.startsWith("//") ? next : null;
}

/**
 * Sign in with a passkey, then your meetings: the Cloudflare host's front page,
 * and the self-hosted server's account page (where the one current meeting is
 * listed). Each meeting links to its officer console, display and join page, and
 * its chairs invite the other officers.
 */
export function Meetings() {
  const [me, setMe] = useState<AccountInfo | null | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [toast] = useToast();

  const load = () =>
    api<AccountInfo | null>("/api/accounts/me").then(
      (account) => {
        const next = nextPath();
        if (account && next) location.replace(next);
        else setMe(account);
      },
      () =>
        setProblem(
          "Accounts aren't set up here. Officers open /chair on the meeting computer instead.",
        ),
    );
  useEffect(() => {
    void load();
  }, []);

  if (problem) return <main className="page banner">{problem}</main>;
  if (me === undefined) return <main className="page empty">Loading…</main>;
  return (
    <main className="page stack-v">
      {me ? <MeetingList me={me} /> : <SignIn onSignedIn={load} />}
      {toast}
    </main>
  );
}

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <h1>Sign in</h1>
      <p className="muted">
        With the passkey you made from your registration link: your phone or
        computer's screen lock, Face ID or fingerprint.
      </p>
      {error && <p className="error">{error}</p>}
      <button
        className="btn-primary btn-big"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await signInWithPasskey();
            onSignedIn();
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? "Waiting for your passkey…" : "Sign in with a passkey"}
      </button>
      <p className="small muted">
        No account? Officers get a registration link from a chair. Members don't
        need one: join with the meeting's link or the one the check-in desk
        gives you.
      </p>
    </>
  );
}

function MeetingList({ me }: { me: AccountInfo }) {
  const [list, setList] = useState<AccountMeetings | null>(null);
  const meetings = list?.meetings;
  const server = list?.host === "server";
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [deviceLink, setDeviceLink] = useState<IssuedLink | null>(null);
  const load = () =>
    api<AccountMeetings>("/api/accounts/meetings").then(setList, (err) =>
      setError((err as Error).message),
    );
  useEffect(() => {
    void load();
  }, []);

  return (
    <>
      <header className="row">
        <h1 style={{ flex: 1 }}>Meetings</h1>
        <span className="small muted">{me.name}</span>
        <button
          className="btn-small"
          onClick={async () => {
            try {
              setDeviceLink(
                await api<IssuedLink>("/api/accounts/me/device-link", {
                  body: {},
                }),
              );
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          Add a device
        </button>
        <button
          className="btn-small"
          onClick={async () => {
            await signOut();
            location.reload();
          }}
        >
          Sign out
        </button>
      </header>
      {deviceLink && (
        <section className="card stack-v">
          <h2>Add a device</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Scan this on the other device, or send yourself the link. It makes a
            passkey there for your account.
          </p>
          <Handout
            url={deviceLink.url}
            expiresAt={deviceLink.expiresAt}
            label={`a passkey for ${me.name}`}
            onClose={() => setDeviceLink(null)}
          />
        </section>
      )}
      {error && <p className="error">{error}</p>}
      {meetings?.length === 0 && (
        <p className="muted">
          {server
            ? "Your account isn't an officer here. Ask a chair for an invite."
            : "You don't run any meetings yet. To join one as a member, open the link its chair shared."}
        </p>
      )}
      {meetings?.map((m) => (
        <MeetingCard key={m.id} meeting={m} me={me} />
      ))}
      {list && (!server || meetings?.some((m) => m.role === "chair")) && (
        <form
          className="card stack-v"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              server &&
              !confirmTwice(
                "Start a new meeting? It replaces the current one, and members will need to join again.",
              )
            )
              return;
            try {
              await api("/api/accounts/meetings", { body: { title } });
              setTitle("");
              await load();
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          <label>
            {server ? "Start the next meeting" : "New meeting"}
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="General meeting, November"
              maxLength={80}
              required
            />
          </label>
          <button className="btn-primary">
            {server ? "Start new meeting" : "Create meeting"}
          </button>
          <p className="small faint" style={{ margin: 0 }}>
            {server
              ? "The current meeting's record is kept. Officers stay."
              : "You'll be its chair."}
          </p>
        </form>
      )}
    </>
  );
}

function MeetingCard({
  meeting,
  me,
}: {
  meeting: AccountMeeting;
  me: AccountInfo;
}) {
  const base = meeting.base;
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
      {meeting.role === "chair" && (
        <Officers path={meeting.officersPath} me={me} />
      )}
    </section>
  );
}

const ROLE_OPTIONS = [
  ["facilitator", "Facilitator"],
  ["chair", "Chair"],
] as const;
const roleName = (role: OfficerRole) =>
  role === "chair" ? "Chair" : "Facilitator";

/** Who may open this meeting's officer console, and invites still open. */
function Officers({ path, me }: { path: string; me: AccountInfo }) {
  const [data, setData] = useState<OfficerList | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<OfficerRole>("facilitator");
  const [invite, setInvite] = useState<(IssuedLink & { name: string }) | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const call = async (sub: string, method: string, body?: unknown) => {
    setError(null);
    try {
      setData(
        await api<OfficerList>(`${path}/${sub}`, {
          method,
          body,
        }),
      );
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  };
  return (
    <details
      onToggle={(e) => {
        if ((e.target as HTMLDetailsElement).open && !data)
          void call("officers", "GET");
      }}
    >
      <summary className="small">Officers</summary>
      <ul className="list">
        {data?.officers.map((o) => (
          <li key={o.userId}>
            <span style={{ flex: 1, minWidth: 0 }}>{o.name}</span>
            {o.userId === me.id ? (
              <span className="small muted">{roleName(o.role)} (you)</span>
            ) : (
              <>
                <Segmented
                  label={`${o.name}'s role`}
                  value={o.role}
                  onChange={(r) =>
                    void call("officers", "POST", { userId: o.userId, role: r })
                  }
                  options={ROLE_OPTIONS}
                />
                <button
                  className="btn-small btn-danger"
                  onClick={() => {
                    if (confirmTwice(`Remove ${o.name} as an officer?`))
                      void call("officers", "DELETE", { userId: o.userId });
                  }}
                >
                  Remove
                </button>
              </>
            )}
          </li>
        ))}
        {data?.invites.map((i) => (
          <li key={i.id}>
            <span style={{ flex: 1, minWidth: 0 }} className="muted">
              {i.name ?? "Unnamed invite"} · invited as {roleName(i.role)}
            </span>
            <button
              className="btn-small"
              onClick={() => void call("invites", "DELETE", { id: i.id })}
            >
              Cancel invite
            </button>
          </li>
        ))}
      </ul>
      {invite ? (
        <div className="stack-v" style={{ marginTop: "0.5rem" }}>
          <p className="small" style={{ margin: 0 }}>
            Give {invite.name || "them"} this link. It makes their account with
            a passkey, or adds the role to the account they already have.
          </p>
          <Handout
            url={invite.url}
            expiresAt={invite.expiresAt}
            label={`officer invite for ${invite.name || "a new officer"}`}
            onClose={() => {
              setInvite(null);
              void call("officers", "GET");
            }}
          />
        </div>
      ) : (
        <form
          className="stack-v"
          style={{ gap: "0.4rem", marginTop: "0.5rem" }}
          onSubmit={async (e) => {
            e.preventDefault();
            setError(null);
            try {
              const link = await api<IssuedLink>(`${path}/invites`, {
                body: { name: name.trim(), role },
              });
              setInvite({ ...link, name: name.trim() });
              setName("");
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          <label>
            Invite an officer <span className="faint small">(their name)</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
            />
          </label>
          <Segmented
            label="Role"
            value={role}
            onChange={setRole}
            options={ROLE_OPTIONS}
          />
          {error && <p className="error">{error}</p>}
          <button>Make an invite link</button>
        </form>
      )}
    </details>
  );
}
