import { describe, expect, it } from "vitest";
import type { LoggedEvent } from "../src/log.js";
import { needsYou, crewNotes, renderHtml, renderMarkdown, summarize, type Summary } from "../src/report.js";
import type { ShiftMeta } from "../src/shift.js";

const counts = (s: number) => ({ bugs: 1, vulnerabilities: 0, code_smells: s, security_hotspots: 2 });
const meta: ShiftMeta = {
  shiftId: "2026-12-22",
  startedAt: "2026-12-22T16:00:00.000Z",
  branch: "graveyard-shift/2026-12-22",
  repos: {
    kintsugi: {
      repo: "kintsugi", dir: "/w/kintsugi", branch: "graveyard-shift/2026-12-22", projectKey: "k",
      gate: ["test", "build"], excluded: [], planned: 4, openIssues: 40,
      before: { counts: counts(38), gate: { status: "ERROR", conditions: [] } },
      after: { counts: counts(36), gate: { status: "OK", conditions: [] }, scanOk: true },
      finishedAt: "2026-12-22T19:00:00.000Z"
    }
  }
};
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 22, h, m)).toISOString();
const done = (h: number, key: string, outcome: unknown): LoggedEvent => ({ ts: at(h), type: "issue.done", repo: "kintsugi", issue: key, rule: "typescript:S1854", file: "src/a.ts", outcome });
const events: LoggedEvent[] = [
  { ts: at(16), type: "shift.planned", shiftId: "2026-12-22" },
  { ts: at(16), type: "shift.start" },
  { ts: at(16, 5), type: "issue.tirion", repo: "kintsugi", issue: "K1", usage: { cost_usd: 0.02 } },
  done(16, "K1", { kind: "kept", sha: "abc1234", files: ["src/a.ts"] }),
  done(17, "K2", { kind: "reverted", reason: "checks", detail: "test: 1 failed" }),
  { ts: at(17, 30), type: "shift.resumed", inFlight: "K3", done: 2 },
  done(18, "K3", { kind: "kept", sha: "def5678", files: ["src/b.ts"] }),
  done(18, "K4", { kind: "skipped", reason: "generated file" }),
  { ts: at(19), type: "repo.finished", repo: "kintsugi", kept: 2, pushed: true, scanOk: true },
  { ts: at(23, 30), type: "shift.end", done: 4, dead: 0, left: 0 }
];
const supervisor = ["2026-12-22T17:29:58Z chaos-kill: kill -9 4242 (pull the plug)"];

describe("report", () => {
  it("summary counts match the sample log", () => {
    const s = summarize(events, meta, supervisor);
    const k = s.repos[0];
    expect(k).toMatchObject({ repo: "kintsugi", planned: 4, attempted: 3, kept: 2, skipped: 1 });
    expect(k.reverted).toEqual({ checks: 1 });
    expect(s.totals).toMatchObject({ kept: 2, attempted: 3, planned: 4, repos: 1 });
    expect(s.wallClock).toBe("7 h 30 min");
    expect(s.costUsd).toBeCloseTo(0.02);
    expect(k.compareUrl).toBe("https://github.com/rimurut12x-droid/kintsugi/compare/main...graveyard-shift/2026-12-22");
  });

  it("markdown headline uses computed numbers", () => {
    const md = renderMarkdown(summarize(events, meta, supervisor));
    expect(md).toContain("While you were away, Graveyard Shift fixed 2 of 4 SonarQube issues across 1 repo.");
    expect(md).toContain("Every kept change passed the repo's own checks.");
    expect(md).toContain("ERROR → OK");
  });

  it("report shows each resume with UTC time", () => {
    const md = renderMarkdown(summarize(events, meta, supervisor));
    expect(md).toContain("2026-12-22 17:29:58 UTC");
    expect(md).toContain("2026-12-22 17:30:00 UTC");
    expect(md).toMatch(/resumed.*K3/);
  });

  it("html escapes text and carries the same headline", () => {
    const evil = [...events, done(18, "K9", { kind: "reverted", reason: "checks", detail: "<script>x</script>" })];
    const html = renderHtml(summarize(evil, meta, supervisor));
    expect(html).toContain("Graveyard Shift fixed 2 of 4");
    expect(html).not.toContain("<script>x</script>");
  });

  it("an issue finished twice (re-run after a kill) is counted once, last outcome wins", () => {
    const twice = [...events, done(19, "K2", { kind: "kept", sha: "aaa1111", files: [] })];
    const k = summarize(twice, meta, supervisor).repos[0];
    expect(k.kept).toBe(3);
    expect(k.reverted).toEqual({});
  });

  it("timeline tells the truth about push and scan", () => {
    const bad = events.map((e) => (e.type === "repo.finished" ? { ...e, pushed: false, scanOk: false } : e));
    const md = renderMarkdown(summarize(bad, meta, supervisor));
    expect(md).not.toContain("branch pushed and analysed");
    expect(md).toContain("push failed");
  });

  it("patrol rounds add found issues to planned and show retries and referee results", () => {
    const more: LoggedEvent[] = [
      ...events.slice(0, -1),
      { ts: at(20), type: "shift.patrol", round: 1, jobs: 2, repos: { kintsugi: { read: "graveyard-shift/2026-12-22", open: 30, fresh: 1, retries: 1, stillOpen: 1 } } },
      { ts: at(20), type: "issue.referee_open", repo: "kintsugi", round: 1, issue: "K3", rule: "typescript:S1854", file: "src/b.ts" },
      { ts: at(20, 30), type: "shift.patrol", round: 2, jobs: 0, repos: { kintsugi: { read: "graveyard-shift/2026-12-22", open: 30, fresh: 0, retries: 0, stillOpen: 1 } } },
      done(21, "K2", { kind: "kept", sha: "fff0000", files: ["src/a.ts"] }),
      events.at(-1) as LoggedEvent
    ];
    const s = summarize(more, meta, supervisor);
    expect(s.repos[0].planned).toBe(5);
    expect(s.patrol).toEqual({ rounds: 2, found: 1, retries: 1, refereeOpen: 1 });
    expect(s.repos[0].kept).toBe(3);
    expect(s.timeline.some((t) => t.what === "patrol round 1: SonarQube rescanned, 1 new issue queued, 1 reverted issue retried")).toBe(true);
    expect(s.timeline.some((t) => t.what.startsWith("patrol round 2"))).toBe(false);
    expect(renderMarkdown(s)).toContain("SonarQube still reports 1 kept fix");
  });

  it("a repo with a pull request links it and shows the PR's SonarQube result", () => {
    const withPr: ShiftMeta = { ...meta, repos: { kintsugi: { ...meta.repos.kintsugi, pr: { number: 5, url: "https://github.com/rimurut12x-droid/kintsugi/pull/5" }, after: { counts: { bugs: 0, vulnerabilities: 0, code_smells: 1, security_hotspots: 0 }, gate: { status: "OK", conditions: [] }, scanOk: true } } } };
    const s = summarize([...events.slice(0, -1), { ts: at(19), type: "repo.pr_opened", repo: "kintsugi", pr: 5, url: "u" }, events.at(-1) as LoggedEvent], withPr, supervisor);
    const md = renderMarkdown(s);
    expect(md).toContain("[PR #5](https://github.com/rimurut12x-droid/kintsugi/pull/5)");
    expect(md).toContain("New in the PR");
    expect(md).toContain("0 / 0 / 1");
    expect(renderHtml(s)).toContain("PR #5");
    expect(s.timeline.some((t) => t.what === "kintsugi: pull request #5 opened for SonarQube to analyse")).toBe(true);
  });

  it("no secret-like strings in output", () => {
    const evil = [...events, done(18, "K8", { kind: "reverted", reason: "checks", detail: "token sqp_abcdef123 and sk-or-v1-99" })];
    const s = summarize(evil, meta, supervisor);
    const out = renderMarkdown(s) + renderHtml(s);
    expect(out).not.toMatch(/sqp_[a-z0-9]+|sk-or-[a-z0-9-]+|squ_[a-z0-9]+/i);
  });

  describe("needsYou", () => {
    it("returns lines for ERROR, unknown, OK and skipped", () => {
      const s: Summary = {
        shiftId: "test",
        repos: [
          {
            repo: "errorRepo", planned: 0, openIssues: 0, attempted: 0, kept: 0, skipped: 0,
            reverted: {}, gate: [], excluded: [],
            before: { counts: counts(0), gate: { status: "OK", conditions: [] } },
            compareUrl: "",
            pr: { number: 3, url: "https://..." },
            after: { counts: counts(10), gate: { status: "ERROR", conditions: [] }, scanOk: true },
            keptList: [], revertedList: [],
          },
          {
            repo: "okRepo", planned: 0, openIssues: 0, attempted: 0, kept: 0, skipped: 0,
            reverted: {}, gate: [], excluded: [],
            before: { counts: counts(0), gate: { status: "OK", conditions: [] } },
            compareUrl: "",
            pr: { number: 7, url: "https://..." },
            after: { counts: counts(5), gate: { status: "OK", conditions: [] }, scanOk: true },
            keptList: [], revertedList: [],
          },
          {
            repo: "unknownRepo", planned: 0, openIssues: 0, attempted: 0, kept: 0, skipped: 0,
            reverted: {}, gate: [], excluded: [],
            before: { counts: counts(0), gate: { status: "OK", conditions: [] } },
            compareUrl: "",
            pr: { number: 11, url: "https://..." },
            keptList: [], revertedList: [],
          },
        ],
        totals: { repos: 3, planned: 0, attempted: 0, kept: 0, reverted: 0, skipped: 1 },
        wallClock: "0 min", timeline: [], costUsd: 0, tirionRuns: 0,
        patrol: { rounds: 0, found: 0, retries: 0, refereeOpen: 0 },
      };
      expect(needsYou(s)).toEqual([
        "Fix first: errorRepo PR #3 did not pass the SonarQube quality gate.",
        "Wait: unknownRepo PR #11 has no SonarQube result yet.",
        "Ready to review: 1 pull request passed the quality gate (okRepo #7).",
        "Left for a human: 1 issue the triager did not think were safe one-file fixes.",
      ]);
    });

    it("returns empty array when nothing needs attention", () => {
      const s: Summary = {
        shiftId: "test", repos: [],
        totals: { repos: 0, planned: 0, attempted: 0, kept: 0, reverted: 0, skipped: 0 },
        wallClock: "0 min", timeline: [], costUsd: 0, tirionRuns: 0,
        patrol: { rounds: 0, found: 0, retries: 0, refereeOpen: 0 },
      };
      expect(needsYou(s)).toEqual([]);
    });
  });

  describe("crewNotes", () => {
    it("includes triager, tirion, verifier and plug when counts are non-zero", () => {
      const s: Summary = {
        shiftId: "test",
        repos: [
          {
            repo: "r", planned: 0, openIssues: 0, attempted: 0, kept: 0, skipped: 0,
            reverted: { verifier_rejected: 2 }, gate: [], excluded: [],
            before: { counts: counts(0), gate: { status: "OK", conditions: [] } },
            compareUrl: "", keptList: [], revertedList: [],
          },
        ],
        totals: { repos: 1, planned: 0, attempted: 0, kept: 0, reverted: 2, skipped: 3 },
        wallClock: "0 min",
        timeline: [{ at: "x", what: "pull-the-plug: shift process killed with kill -9" }],
        costUsd: 0.05, tirionRuns: 4,
        patrol: { rounds: 0, found: 0, retries: 0, refereeOpen: 0 },
      };
      expect(crewNotes(s)).toEqual([
        "Triager: I said no to 3 issues. Sorry, those are yours.",
        "Tirion: 4 runs, reported cost $0.05. No coffee breaks.",
        "Verifier: 2 edits passed every test and I still threw them out. Green is not the same as right.",
        "The plug: pulled 1 time. We noticed. We carried on.",
      ]);
    });

    it("leaves out notes when their count is zero", () => {
      const s: Summary = {
        shiftId: "test", repos: [],
        totals: { repos: 0, planned: 0, attempted: 0, kept: 0, reverted: 0, skipped: 0 },
        wallClock: "0 min", timeline: [], costUsd: 0, tirionRuns: 0,
        patrol: { rounds: 0, found: 0, retries: 0, refereeOpen: 0 },
      };
      expect(crewNotes(s)).toEqual([]);
    });
  });

  it("markdown includes Needs you and Notes from the crew sections", () => {
    const md = renderMarkdown(summarize(events, meta, supervisor));
    expect(md).toContain("## Needs you");
    expect(md).toContain("## Notes from the crew");
    expect(md).toContain("Left for a human: 1 issue");
    expect(md).toContain("Triager: I said no");
  });

  it("html includes Needs you and Notes from the crew sections", () => {
    const html = renderHtml(summarize(events, meta, supervisor));
    expect(html).toContain("Needs you</h2>");
    expect(html).toContain("Notes from the crew</h2>");
    expect(html).toContain("Left for a human: 1 issue");
  });
});
