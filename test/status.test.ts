import { describe, expect, it } from "vitest";
import type { LoggedEvent } from "../src/log.js";
import { renderStatus } from "../src/status.js";
import type { ShiftMeta } from "../src/shift.js";

const counts = (s: number) => ({ bugs: 1, vulnerabilities: 0, code_smells: s, security_hotspots: 2 });

const meta: ShiftMeta = {
  shiftId: "2026-12-22",
  startedAt: "2026-12-22T16:00:00.000Z",
  branch: "graveyard-shift/2026-12-22",
  repos: {
    kintsugi: {
      repo: "kintsugi",
      dir: "/w/kintsugi",
      branch: "graveyard-shift/2026-12-22",
      projectKey: "k",
      gate: ["test", "build"],
      excluded: [],
      planned: 4,
      openIssues: 40,
      before: { counts: counts(38), gate: { status: "ERROR", conditions: [] } },
      after: { counts: counts(36), gate: { status: "OK", conditions: [] }, scanOk: true },
      pr: { number: 5, url: "https://github.com/rimurut12x-droid/kintsugi/pull/5" },
      finishedAt: "2026-12-22T19:00:00.000Z"
    },
    another: {
      repo: "another",
      dir: "/w/another",
      branch: "graveyard-shift/2026-12-22",
      projectKey: "a",
      gate: ["test"],
      excluded: [],
      planned: 2,
      openIssues: 10,
      before: { counts: counts(10), gate: { status: "ERROR", conditions: [] } },
      pr: { number: 6, url: "https://github.com/rimurut12x-droid/another/pull/6" },
      finishedAt: "2026-12-22T20:00:00.000Z"
    }
  }
};

const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 22, h, m)).toISOString();
const done = (h: number, key: string, outcome: unknown): LoggedEvent => ({
  ts: at(h),
  type: "issue.done",
  repo: "kintsugi",
  issue: key,
  rule: "typescript:S1854",
  file: "src/a.ts",
  outcome
});

const events: LoggedEvent[] = [
  { ts: at(16), type: "shift.start" },
  done(16, "K1", { kind: "kept", sha: "abc1234" }),
  done(17, "K2", { kind: "reverted", reason: "checks", detail: "test: 1 failed" }),
  { ts: at(17, 30), type: "shift.resumed", inFlight: "K3", done: 2 },
  done(18, "K3", { kind: "kept", sha: "def5678" }),
  done(18, "K4", { kind: "skipped", reason: "generated file" }),
  { ts: at(19), type: "repo.finished", repo: "kintsugi", kept: 2, pushed: true, scanOk: true },
  { ts: at(23, 30), type: "shift.end", done: 4, dead: 0, left: 0 }
];

describe("status", () => {
  it("renders the counts line", () => {
    const out = renderStatus(meta, events);
    const lines = out.split("\n");
    expect(lines[0]).toBe("Shift 2026-12-22: 4 of 6 issues done, 2 kept, 1 reverted, 1 skipped");
  });

  it("shows a repo with a PR and gate OK", () => {
    const out = renderStatus(meta, events);
    expect(out).toContain("2 kept / 4 planned, PR #5, OK");
  });

  it("shows a repo with a PR but no analysis yet", () => {
    const out = renderStatus(meta, events);
    expect(out).toContain("0 kept / 2 planned, PR #6, waiting for SonarQube");
  });

  it("shows the restarts line", () => {
    const out = renderStatus(meta, events);
    const lines = out.split("\n");
    expect(lines[lines.length - 1]).toBe("Restarts survived: 1");
  });
});
