import { THRESHOLD_LABELS, tallySize, type Vote } from "@meeting/core";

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

/**
 * A closed vote's result. `corrected`: a hand count entered after close
 * changed it; the message says so and gives the result as first announced.
 */
export function voteResultMessage(
  meetingTitle: string,
  vote: Vote,
  corrected = false,
) {
  const r = vote.result!;
  const t = r.total;
  const rule =
    vote.threshold === "unanimous"
      ? "unanimous"
      : `${THRESHOLD_LABELS[vote.threshold].toLowerCase()} of votes cast`;
  const counts = `${t.yes} yes · ${t.no} no · ${t.abstain} abstain`;
  const verdict =
    (r.passed ? "✅ *Passed*" : "❌ *Failed*") +
    (corrected ? " (corrected)" : "");
  const handRooms = r.rooms.filter((room) => room.hand).length;
  const breakdown = r.hand
    ? ` (${tallySize(r.app)} in the app, ${tallySize(r.hand)} counted by hand in ${handRooms} ${handRooms === 1 ? "room" : "rooms"})`
    : "";
  const first = vote.announced;
  const was =
    corrected && first
      ? ` · first announced as ${first.passed ? "passed" : "failed"}, ${first.total.yes}–${first.total.no}–${first.total.abstain}`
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
            text: `${counts}${breakdown} · needed ${rule} · ${r.eligible} eligible${was}`,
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
