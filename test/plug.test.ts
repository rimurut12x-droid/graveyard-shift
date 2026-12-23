import { describe, expect, it } from "vitest";
import { checkPlug } from "../src/plug.js";
import type { LoggedEvent } from "../src/log.js";

const sec = (s: number) => new Date(Date.UTC(2026, 0, 15, 12, 0, s)).toISOString();
const KILLED_AT = sec(50);
const start = (s: number, issue: string): LoggedEvent => ({ ts: sec(s), type: "issue.start", issue });
const done = (s: number, issue: string): LoggedEvent => ({ ts: sec(s), type: "issue.done", issue });
const resumed = (inFlight: string): LoggedEvent => ({ ts: sec(51), type: "shift.resumed", inFlight });
// K1 is finished and K2 is in progress when the kill lands.
const before = [start(1, "K1"), done(2, "K1"), start(3, "K2")];
const verdict = (after: LoggedEvent[]) => checkPlug([...before, ...after], KILLED_AT).checks.map((c) => c.pass);

describe("checkPlug", () => {
  it.each<[string, LoggedEvent[], boolean[]]>([
    ["passes when the interrupted issue is finished once after the restart", [resumed("K2"), start(52, "K2"), done(53, "K2"), done(54, "K3")], [true, true, true]],
    ["passes with several issues in flight", [resumed("K2,K3"), done(53, "K2"), done(54, "K3")], [true, true, true]],
    ["ignores the #retry suffix of an in-flight key", [resumed("K2#retry"), done(53, "K2")], [true, true, true]],
    ["fails when the shift never resumed", [], [false, true, false]],
    ["fails when a finished issue is done again", [resumed("K2"), done(53, "K2"), done(54, "K1")], [true, false, true]],
    ["fails when the interrupted issue never finishes", [resumed("K2"), done(53, "K3")], [true, true, false]],
    ["fails when nothing was in flight", [resumed("")], [true, true, false]]
  ])("%s", (_name, after, expected) => {
    expect(verdict(after)).toEqual(expected);
    expect(checkPlug([...before, ...after], KILLED_AT).pass).toBe(expected.every(Boolean));
  });
});
