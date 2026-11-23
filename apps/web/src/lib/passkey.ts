// Passkeys on the Cloudflare host: better-auth's passkey endpoints, driven with
// SimpleWebAuthn in the browser. Accounts have nothing else: no password, no email.
import {
  startAuthentication,
  startRegistration,
  WebAuthnError,
} from "@simplewebauthn/browser";

/** better-auth's endpoints answer errors as `{ message }`, not `{ error }`. */
export async function authCall<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers:
      init.body === undefined ? {} : { "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    message?: string;
  };
  if (!res.ok)
    throw new Error(data.message ?? `Request failed (${res.status})`);
  return data;
}

/** The browser's own wording for a cancelled prompt is unhelpful; say what happened. */
function explain(err: unknown): Error {
  if (err instanceof WebAuthnError && err.code === "ERROR_CEREMONY_ABORTED")
    return new Error("Cancelled.");
  if (err instanceof Error && err.name === "NotAllowedError")
    return new Error("No passkey was used. Try again when you're ready.");
  return err instanceof Error ? err : new Error(String(err));
}

/**
 * Makes a passkey from a registration link: a new account named `name`, or a new
 * passkey for the account the link is for. Signs this device in.
 */
export async function registerPasskey(token: string, name?: string) {
  // By POST to the worker, which hands it to better-auth: never in a URL.
  const options = await fetch("/api/cloud/links/passkey-options", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token, name }),
  });
  const optionsJSON = (await options.json().catch(() => ({}))) as Parameters<
    typeof startRegistration
  >[0]["optionsJSON"] & { message?: string; error?: string };
  if (!options.ok)
    throw new Error(
      optionsJSON.message ??
        optionsJSON.error ??
        `Request failed (${options.status})`,
    );
  let response;
  try {
    response = await startRegistration({ optionsJSON });
  } catch (err) {
    throw explain(err);
  }
  await authCall("/api/auth/passkey/verify-registration", {
    body: { response, createSession: true },
  });
}

/** Signs in with any passkey this device or its password manager has for the site. */
export async function signInWithPasskey() {
  const optionsJSON = await authCall<
    Parameters<typeof startAuthentication>[0]["optionsJSON"]
  >("/api/auth/passkey/generate-authenticate-options");
  let response;
  try {
    response = await startAuthentication({ optionsJSON });
  } catch (err) {
    throw explain(err);
  }
  await authCall("/api/auth/passkey/verify-authentication", {
    body: { response },
  });
}

export const signOut = () => authCall("/api/auth/sign-out", { body: {} });
