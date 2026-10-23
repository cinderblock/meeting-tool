import { THRESHOLD_LABELS, type Vote } from "@meeting/core";

/**
 * Results go to Slack through an incoming webhook: the chapter's Slack admin
 * creates one for the channel and pastes its URL on the host console. A
 * webhook can only post to that one channel, which is all this needs.
 *
 * Names are never posted, even for a roll call: Slack is the wrong place for a
 * member-by-member record.
 */

export const SLACK_WEBHOOK_PREFIX = "https://hooks.slack.com/services/";

export function isSlackWebhook(url: string): boolean {
  return url.startsWith(SLACK_WEBHOOK_PREFIX) && !/\s/.test(url);
}

export function voteResultMessage(meetingTitle: string, vote: Vote) {
  const r = vote.result!;
  const t = r.total;
  const rule =
    vote.threshold === "unanimous"
      ? "unanimous"
      : `${THRESHOLD_LABELS[vote.threshold].toLowerCase()} of votes cast`;
  const counts = `${t.yes} yes · ${t.no} no · ${t.abstain} abstain`;
  const verdict = r.passed ? "✅ *Passed*" : "❌ *Failed*";
  const breakdown = r.hand
    ? ` (${r.app.yes + r.app.no + r.app.abstain} in the app, ${r.hand.yes + r.hand.no + r.hand.abstain} counted in the room)`
    : "";
  // Slack's mrkdwn treats &, < and > specially.
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const quoted = esc(vote.question)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  return {
    text: `${r.passed ? "Passed" : "Failed"}: ${vote.question} (${counts})`,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `${verdict} at *${esc(meetingTitle)}*\n${quoted}`,
        },
      },
      {
        type: "context",
        elements: [
          {
            type: "mrkdwn",
            text: `${counts}${breakdown} · needed ${rule} · ${r.eligible} eligible`,
          },
        ],
      },
    ],
  };
}

export async function postToSlack(
  url: string,
  payload: unknown,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return { ok: true };
    return {
      ok: false,
      error: `Slack answered ${res.status}: ${(await res.text()).slice(0, 200)}`,
    };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
