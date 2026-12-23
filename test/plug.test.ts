import { describe, expect, it } from "vitest";
import { checkPlug } from "../src/plug.js";
import type { LoggedEvent } from "../src/log.js";

function e(type: string, ts: string, extra: Record<string, unknown> = {}): LoggedEvent {
  return { ts, type, ...extra };
}

describe("checkPlug", () => {
  it("passes when resumed exists, finished issues have one done, interrupted issue finishes", () => {
    const killedAt = "2026-01-15T12:00:05.000Z";
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z", { shiftId: "plug-1" }),
      e("issue.start", "2026-01-15T12:00:01.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:02.000Z", { issue: "K1" }),
      e("issue.start", "2026-01-15T12:00:03.000Z", { issue: "K2" }),
      // KILL at 12:00:05
      e("shift.resumed", "2026-01-15T12:00:06.000Z", { inFlight: "K2" }),
      e("issue.start", "2026-01-15T12:00:07.000Z", { issue: "K2" }),
      e("issue.done", "2026-01-15T12:00:08.000Z", { issue: "K2" }),
      e("issue.start", "2026-01-15T12:00:09.000Z", { issue: "K3" }),
      e("issue.done", "2026-01-15T12:00:10.000Z", { issue: "K3" }),
    ];
    const result = checkPlug(events, killedAt);
    expect(result.pass).toBe(true);
  });

  it("fails when no shift.resumed exists", () => {
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z"),
    ];
    const result = checkPlug(events, "2026-01-15T12:00:05.000Z");
    expect(result.pass).toBe(false);
    expect(result.checks[0].pass).toBe(false);
  });

  it("fails when a finished issue has two done events", () => {
    const killedAt = "2026-01-15T12:00:05.000Z";
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z"),
      e("issue.start", "2026-01-15T12:00:01.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:02.000Z", { issue: "K1" }),
      // KILL
      e("shift.resumed", "2026-01-15T12:00:06.000Z", { inFlight: "" }),
      e("issue.start", "2026-01-15T12:00:07.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:08.000Z", { issue: "K1" }),
    ];
    const result = checkPlug(events, killedAt);
    expect(result.pass).toBe(false);
    expect(result.checks[1].pass).toBe(false);
  });

  it("fails when the interrupted issue never finishes", () => {
    const killedAt = "2026-01-15T12:00:05.000Z";
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z"),
      e("issue.start", "2026-01-15T12:00:01.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:02.000Z", { issue: "K1" }),
      e("issue.start", "2026-01-15T12:00:03.000Z", { issue: "K2" }),
      // KILL
      e("shift.resumed", "2026-01-15T12:00:06.000Z", { inFlight: "K2" }),
      // K2 never gets a done after restart
    ];
    const result = checkPlug(events, killedAt);
    expect(result.pass).toBe(false);
    expect(result.checks[2].pass).toBe(false);
  });

  it("fails when nothing was in flight: the kill did not interrupt any work", () => {
    const killedAt = "2026-01-15T12:00:05.000Z";
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z"),
      e("issue.start", "2026-01-15T12:00:01.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:02.000Z", { issue: "K1" }),
      e("shift.resumed", "2026-01-15T12:00:06.000Z", { inFlight: "" }),
    ];
    const result = checkPlug(events, killedAt);
    expect(result.checks[2].pass).toBe(false);
    expect(result.checks[2].detail).toContain("nothing was in flight");
  });

  it("issues that appear only after the restart are not checked for duplicates", () => {
    const killedAt = "2026-01-15T12:00:05.000Z";
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z"),
      e("issue.start", "2026-01-15T12:00:01.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:02.000Z", { issue: "K1" }),
      e("shift.resumed", "2026-01-15T12:00:06.000Z", { inFlight: "" }),
      e("issue.start", "2026-01-15T12:00:07.000Z", { issue: "K2" }),
      e("issue.done", "2026-01-15T12:00:08.000Z", { issue: "K2" }),
    ];
    const result = checkPlug(events, killedAt);
    expect(result.checks[1].pass).toBe(true);
  });

  it("strips #retry suffix from in-flight keys when matching", () => {
    const killedAt = "2026-01-15T12:00:05.000Z";
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z"),
      e("issue.start", "2026-01-15T12:00:01.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:02.000Z", { issue: "K1" }),
      e("issue.start", "2026-01-15T12:00:03.000Z", { issue: "K2" }),
      e("shift.resumed", "2026-01-15T12:00:06.000Z", { inFlight: "K2#retry" }),
      e("issue.start", "2026-01-15T12:00:07.000Z", { issue: "K2" }),
      e("issue.done", "2026-01-15T12:00:08.000Z", { issue: "K2" }),
    ];
    const result = checkPlug(events, killedAt);
    expect(result.pass).toBe(true);
  });

  it("passes with multiple in-flight issues", () => {
    const killedAt = "2026-01-15T12:00:05.000Z";
    const events: LoggedEvent[] = [
      e("shift.start", "2026-01-15T12:00:00.000Z"),
      e("issue.start", "2026-01-15T12:00:01.000Z", { issue: "K1" }),
      e("issue.done", "2026-01-15T12:00:02.000Z", { issue: "K1" }),
      e("issue.start", "2026-01-15T12:00:03.000Z", { issue: "K2" }),
      e("issue.start", "2026-01-15T12:00:04.000Z", { issue: "K3" }),
      e("shift.resumed", "2026-01-15T12:00:06.000Z", { inFlight: "K2,K3" }),
      e("issue.start", "2026-01-15T12:00:07.000Z", { issue: "K2" }),
      e("issue.done", "2026-01-15T12:00:08.000Z", { issue: "K2" }),
      e("issue.start", "2026-01-15T12:00:09.000Z", { issue: "K3" }),
      e("issue.done", "2026-01-15T12:00:10.000Z", { issue: "K3" }),
    ];
    const result = checkPlug(events, killedAt);
    expect(result.pass).toBe(true);
  });
});
