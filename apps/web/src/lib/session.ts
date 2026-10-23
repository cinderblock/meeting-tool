import { useCallback, useState } from "react";

/**
 * Tokens live in localStorage, never in cookies or URLs. With no cookies there's
 * nothing for a cross-site request to ride on, and tokens never end up in
 * server or tunnel logs.
 *
 * Officer and member tokens are kept apart: a chair's laptop can also be
 * someone's member device without either session clobbering the other.
 */
export type TokenKind = "officer" | "member";

const key = (kind: TokenKind) => `meeting.${kind}Token`;

export function readToken(kind: TokenKind): string | null {
  try {
    return localStorage.getItem(key(kind));
  } catch {
    return null;
  }
}

export function useToken(kind: TokenKind) {
  const [token, setState] = useState(() => readToken(kind));
  const setToken = useCallback(
    (next: string | null) => {
      if (next) localStorage.setItem(key(kind), next);
      else localStorage.removeItem(key(kind));
      setState(next);
    },
    [kind],
  );
  return [token, setToken] as const;
}

export async function api<T>(
  path: string,
  options: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<T> {
  const res = await fetch(path, {
    method: options.method ?? (options.body === undefined ? "GET" : "POST"),
    headers: {
      ...(options.body === undefined
        ? {}
        : { "content-type": "application/json" }),
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}
