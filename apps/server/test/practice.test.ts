import { describe, expect, test } from "bun:test";
import type { CheckinLinkResponse, MeetingExport } from "@meeting/core";
import { bootTracked, Client, joinAs, pairChair, post } from "./helpers.ts";

const codeOf = (url: string) =>
  new URLSearchParams(new URL(url).hash.slice(1)).get("checkin")!;

describe("practice runs", () => {
  test("resetting signs members out, cancels check-in links and keeps the agenda", async () => {
    const { base } = bootTracked();
    const chairToken = await pairChair(base);
    const chair = await Client.connect(base, chairToken);
    const auth = { authorization: `Bearer ${chairToken}` };
    expect(chair.view?.meeting.practiceRun).toBe(1);

    expect((await chair.run({ type: "agenda.add", title: "Budget" })).ok).toBe(
      true,
    );
    const memberToken = await joinAs(base, "Ana");
    const member = await Client.connect(base, memberToken);
    expect(member.welcome?.viewer.kind).toBe("member");
    const link = (await (
      await post(
        `${base}/api/checkin-links`,
        { name: "Ben", location: "room" },
        auth,
      )
    ).json()) as CheckinLinkResponse;

    expect((await chair.run({ type: "meeting.restart", real: false })).ok).toBe(
      true,
    );
    await chair.until((v) => v.meeting.practiceRun === 2);
    expect(chair.view!.agenda.map((i) => i.title)).toEqual(["Budget"]);
    expect(chair.view!.officer!.participants).toEqual([]);
    await Bun.sleep(100);
    expect(member.revoked).toContain("reset the practice run");
    const stale = await Client.connect(base, memberToken);
    expect(stale.welcome?.tokenRejected).toBe(true);
    const used = await post(`${base}/api/checkin`, { code: codeOf(link.url) });
    expect(used.status).toBe(403);
  });

  test("the real meeting's record holds only the real meeting", async () => {
    const { base } = bootTracked();
    const chairToken = await pairChair(base);
    const chair = await Client.connect(base, chairToken);
    const auth = { authorization: `Bearer ${chairToken}` };
    await chair.run({ type: "meeting.start" });
    await chair.run({ type: "meeting.restart", real: true });
    await chair.until((v) => v.meeting.practiceRun === null);
    expect((await chair.run({ type: "meeting.restart", real: false })).ok).toBe(
      false,
    );

    const run = (await (
      await fetch(`${base}/api/meetings/active/log`, { headers: auth })
    ).json()) as MeetingExport;
    expect(run.events.map((e) => e.type)).toEqual([
      "meeting.created",
      "meeting.restarted",
    ]);
    const all = (await (
      await fetch(`${base}/api/meetings/active/log?scope=all`, {
        headers: auth,
      })
    ).json()) as MeetingExport;
    expect(all.events.map((e) => e.type)).toContain("meeting.started");
  });
});
