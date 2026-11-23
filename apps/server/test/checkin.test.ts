import { describe, expect, test } from "bun:test";
import type { CheckinLinkResponse, JoinResponse } from "@meeting/core";
import { bootTracked, Client, joinAs, pairChair, post } from "./helpers.ts";

const codeOf = (url: string) =>
  new URLSearchParams(new URL(url).hash.slice(1)).get("checkin")!;

describe("check-in links", () => {
  test("the desk checks someone in; their link works once, on one device", async () => {
    const { base } = bootTracked();
    const chairToken = await pairChair(base);
    const chair = await Client.connect(base, chairToken);
    const auth = { authorization: `Bearer ${chairToken}` };

    const res = await post(
      `${base}/api/checkin-links`,
      { name: "Ana", location: "room" },
      auth,
    );
    expect(res.status).toBe(200);
    const link = (await res.json()) as CheckinLinkResponse;
    expect(link.url).toStartWith("https://meeting.example/join#checkin=");
    await chair.until((v) =>
      v.officer!.participants.some((p) => p.id === link.participantId),
    );

    // The phone trades the code for its member token, once.
    const first = await post(`${base}/api/checkin`, { code: codeOf(link.url) });
    expect(first.status).toBe(200);
    const phone = (await first.json()) as JoinResponse;
    expect(phone.participantId).toBe(link.participantId);
    const again = await post(`${base}/api/checkin`, { code: codeOf(link.url) });
    expect(again.status).toBe(403);

    // A new link for Ana signs out the phone the first one let in.
    const member = await Client.connect(base, phone.token);
    expect(member.welcome?.viewer.kind).toBe("member");
    const second = (await (
      await post(
        `${base}/api/checkin-links`,
        { participantId: link.participantId },
        auth,
      )
    ).json()) as CheckinLinkResponse;
    await Bun.sleep(100);
    expect(member.revoked).toContain("new link");
    const stale = await Client.connect(base, phone.token);
    expect(stale.welcome?.tokenRejected).toBe(true);
    const next = await post(`${base}/api/checkin`, {
      code: codeOf(second.url),
    });
    expect(next.status).toBe(200);
  });

  test("only officers issue links", async () => {
    const { base } = bootTracked();
    const memberToken = await joinAs(base, "Ben");
    const res = await post(
      `${base}/api/checkin-links`,
      { name: "Cai", location: "room" },
      { authorization: `Bearer ${memberToken}` },
    );
    expect(res.status).toBe(401);
  });

  test("a links-only meeting refuses the open join page", async () => {
    const { base } = bootTracked();
    const chair = await Client.connect(base, await pairChair(base));
    expect(
      (
        await chair.run({
          type: "meeting.configure",
          config: { joining: "links" },
        })
      ).ok,
    ).toBe(true);
    const res = await post(`${base}/api/join`, {
      name: "Dee",
      location: "room",
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toContain(
      "check-in",
    );
  });
});
