import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Config } from "../src/config.js";
import { openShift, planShift, runShift } from "../src/shift.js";
import { fakeDeps } from "./fixtures/fake-deps.js";

function cfgFor(root: string): Config {
  return {
    root,
    model: "stub",
    sonarOrg: "o",
    targets: [{ repo: "r", sonarProjectKey: "p", deployKey: "", maxIssues: 50 }],
    stateDir: join(root, "state"),
    workDir: join(root, "work"),
    env: {},
    secrets: []
  };
}
const tmp = () => mkdtempSync(join(tmpdir(), "gs-shift-"));
// the fake git reports the issue's own file as changed
function scoped(deps: ReturnType<typeof fakeDeps>) {
  let current = "";
  const crewTriage = deps.crew.triage;
  deps.crew.triage = async (issue, s) => {
    current = issue.file;
    return crewTriage(issue, s);
  };
  deps.git.changedFiles = async () => [current];
  return deps;
}

describe("shift", () => {
  it("planShift is idempotent", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 4, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    await planShift(cfgFor(root), deps, "S1");
    const { queue } = openShift(join(root, "state"), "S1");
    expect(queue.list().length).toBe(4);
  });

  it("orders jobs by severity", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 3, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", {});
    const { log } = openShift(join(root, "state"), "S1");
    const starts = log.read().filter((e) => e.type === "issue.start").map((e) => e.issue);
    expect(starts[0]).toBe("K3"); // the BLOCKER
  });

  it("repo is pushed and scanned once when its last job completes", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 3, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", {});
    await runShift(cfgFor(root), deps, "S1", {});
    expect(deps.calls.push).toBe(1);
    expect(deps.calls.scan).toBe(1);
    const { meta, log } = openShift(join(root, "state"), "S1");
    expect(meta().repos.r.after?.gate.status).toBe("OK");
    expect(log.read().filter((e) => e.type === "repo.finished")).toHaveLength(1);
  });

  it("a repo without a passing test command is not a target", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 3, markDir: join(root, "m") }));
    deps.baseline = async () => ({ gate: ["build"], excluded: [{ name: "test", tail: "1 failed" }], installFailed: false });
    await planShift(cfgFor(root), deps, "S1");
    const { queue, log } = openShift(join(root, "state"), "S1");
    expect(queue.list()).toHaveLength(0);
    expect(log.read().some((e) => e.type === "repo.excluded" && e.repo === "r")).toBe(true);
  });

  it("one failing target does not stop the others, and a rerun does not redo the good one", async () => {
    const root = tmp();
    const cfg = cfgFor(root);
    cfg.targets = [
      { repo: "bad", sonarProjectKey: "x", deployKey: "", maxIssues: 5 },
      { repo: "r", sonarProjectKey: "p", deployKey: "", maxIssues: 5 }
    ];
    const deps = scoped(fakeDeps({ n: 2, markDir: join(root, "m") }));
    let clones = 0;
    const clone = deps.git.prepareClone;
    deps.git.prepareClone = async (o) => {
      clones++;
      if (o.dir.endsWith("bad")) throw new Error("repository not found");
      return clone(o);
    };
    await planShift(cfg, deps, "S1");
    await planShift(cfg, deps, "S1");
    const { queue, log, meta } = openShift(join(root, "state"), "S1");
    expect(queue.list()).toHaveLength(2);
    expect(Object.keys(meta().repos)).toEqual(["r"]);
    expect(log.read().filter((e) => e.type === "repo.plan_failed")).toHaveLength(1);
    expect(clones).toBe(2);
  });

  it("at the deadline, repos with kept changes are still pushed and scanned", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 3, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    let n = 0;
    const tirion = deps.tirion;
    const stopAfterOne = Date.now() + 60_000;
    deps.tirion = async (o) => {
      n++;
      return tirion(o);
    };
    // run one issue, then hit the deadline
    const realNow = Date.now;
    let calls = 0;
    Date.now = () => (calls++ > 6 && n >= 1 ? stopAfterOne + 1 : realNow());
    try {
      await runShift(cfgFor(root), deps, "S1", { until: stopAfterOne });
    } finally {
      Date.now = realNow;
    }
    const { queue } = openShift(join(root, "state"), "S1");
    expect(queue.list({ state: "queued" }).length).toBeGreaterThan(0);
    expect(deps.calls.push).toBe(1);
    expect(deps.calls.scan).toBe(1);
  });

  it("a restarted shift kills orphan children left by the dead one", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 1, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    const orphan = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
    const reg = join(root, "state", "S1", "children");
    mkdirSync(reg, { recursive: true });
    writeFileSync(join(reg, String(orphan.pid)), "");
    const gone = new Promise((r) => orphan.once("exit", r));
    await runShift(cfgFor(root), deps, "S1", {});
    await gone;
    expect(orphan.killed || orphan.exitCode !== null || orphan.signalCode !== null).toBe(true);
  });

  it("patrol retries a reverted issue once, with the reason, until the deadline", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 2, markDir: join(root, "m") }));
    const prompts: string[] = [];
    const tirion = deps.tirion;
    deps.tirion = async (o) => {
      prompts.push(o.prompt);
      return tirion(o);
    };
    let f1Checks = 0;
    deps.checks = async () => {
      const k1 = prompts.at(-1)?.includes("issue K1") ?? false;
      if (k1 && f1Checks++ === 0) return { test: { ok: false, ms: 1, tail: "1 failing test" } };
      return { test: { ok: true, ms: 1, tail: "" } };
    };
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", { until: Date.now() + 1500, patrolMs: 50 });
    const k1 = prompts.filter((p) => p.includes("issue K1"));
    expect(k1.length).toBe(2);
    expect(k1[1]).toContain("Previous attempt was reverted");
    const { log } = openShift(join(root, "state"), "S1");
    const types = log.read().map((e) => e.type);
    expect(types).toContain("shift.patrol");
    expect(log.read().find((e) => e.type === "shift.end")?.reason).toBe("deadline");
  });

  it("patrol picks up issues that appear on the shift branch after the push", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 1, markDir: join(root, "m") }));
    const base = deps.sonar.issues;
    deps.sonar.issues = async (k, branch) => {
      const list = await base(k, branch);
      return branch ? [...list, { ...list[0], key: "K9", rule: "typescript:S1481", message: "new smell", file: "src/f1.ts" }] : list;
    };
    const prompts: string[] = [];
    const tirion = deps.tirion;
    deps.tirion = async (o) => {
      prompts.push(o.prompt);
      return tirion(o);
    };
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", { until: Date.now() + 1500, patrolMs: 50 });
    expect(prompts.filter((p) => p.includes("issue K9")).length).toBe(1);
    expect(deps.calls.push).toBe(2);
  });

  it("with a PR opener, each repo gets one pull request and SonarQube is read on it", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 2, markDir: join(root, "m") }));
    const opened: string[] = [];
    deps.openPr = async ({ repo, branch }) => {
      opened.push(`${repo}:${branch}`);
      return { number: 5, url: "https://github.com/o/r/pull/5" };
    };
    const scans: (string | undefined)[] = [];
    deps.runScan = async ({ branch }) => {
      scans.push(branch);
      return { ok: true, output: "" };
    };
    const reads: (string | undefined)[] = [];
    const base = deps.sonar.issues;
    deps.sonar.issues = async (k, ref) => {
      reads.push(ref);
      return base(k, ref);
    };
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", { until: Date.now() + 800, patrolMs: 50 });
    expect(new Set(opened)).toEqual(new Set(["r:graveyard-shift/S1"]));
    expect(scans[0]).toBe("pr:5");
    expect(reads).toContain("pr:5");
    const { meta, log } = openShift(join(root, "state"), "S1");
    expect(meta().repos.r.pr).toEqual({ number: 5, url: "https://github.com/o/r/pull/5" });
    expect(log.read().filter((e) => e.type === "repo.pr_opened")).toHaveLength(1);
  });

  it("a failing PR opener falls back to the plain branch", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 1, markDir: join(root, "m") }));
    deps.openPr = async () => {
      throw new Error("GitHub answered 403");
    };
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", {});
    const { meta, log } = openShift(join(root, "state"), "S1");
    expect(meta().repos.r.pr).toBeUndefined();
    expect(log.read().some((e) => e.type === "repo.pr_failed")).toBe(true);
    expect(meta().repos.r.finishedAt).toBeDefined();
  });

  it("a pull request analysed after the wait is picked up by the next patrol", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 1, markDir: join(root, "m") }));
    deps.openPr = async () => ({ number: 5, url: "u" });
    deps.runScan = async () => ({ ok: false, output: "no SonarQube analysis of the branch before the timeout" });
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", { until: Date.now() + 600, patrolMs: 50 });
    const { meta, log } = openShift(join(root, "state"), "S1");
    expect(meta().repos.r.after?.scanOk).toBe(true);
    expect(meta().repos.r.after?.gate.status).toBe("OK");
    expect(log.read().some((e) => e.type === "repo.after_late" && e.repo === "r")).toBe(true);
  });

  it("a restarted shift opens pull requests for repos that were pushed before it had a PR opener", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 1, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", {});
    let opened = 0;
    deps.openPr = async () => {
      opened++;
      return { number: 8, url: "u8" };
    };
    await runShift(cfgFor(root), deps, "S1", {});
    await runShift(cfgFor(root), deps, "S1", {});
    expect(opened).toBe(1);
    const { meta } = openShift(join(root, "state"), "S1");
    expect(meta().repos.r.pr?.number).toBe(8);
  });

  it("stops at until", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 3, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", { until: Date.now() - 1000 });
    const { log } = openShift(join(root, "state"), "S1");
    expect(log.read().map((e) => e.type)).toEqual(["repo.planned", "shift.planned", "shift.start", "repo.finished", "shift.end"]);
  });

  it("resume after SIGKILL does not redo finished jobs", async () => {
    const root = tmp();
    const child = spawn(process.execPath, ["--import", "tsx", join(import.meta.dirname, "fixtures", "shift-child.ts"), root, "4", "K2"], {
      stdio: ["ignore", "pipe", "pipe"]
    });
    const exited = new Promise((r) => child.once("exit", r));
    let err = "";
    child.stderr.on("data", (b) => (err += b));
    const marker = join(root, "marks", "hanging");
    for (let i = 0; i < 200 && !existsSync(marker); i++) await new Promise((r) => setTimeout(r, 100));
    expect(existsSync(marker), err).toBe(true);
    const pid = Number(readFileSync(join(root, "state", "S1", "shift.pid"), "utf8"));
    expect(pid).toBe(child.pid);
    child.kill("SIGKILL");
    await exited;

    writeFileSync(join(root, "marks", "resumed"), "1");
    const deps = scoped(fakeDeps({ n: 4, markDir: join(root, "marks") }));
    await runShift(cfgFor(root), deps, "S1", {});

    const { log } = openShift(join(root, "state"), "S1");
    const events = log.read();
    const resumed = events.find((e) => e.type === "shift.resumed");
    expect(resumed?.inFlight).toBe("K2");
    const done = events.filter((e) => e.type === "issue.done").map((e) => e.issue as string);
    expect(done.sort()).toEqual(["K1", "K2", "K3", "K4"]);
    expect(deps.calls.tirion).toBe(2); // K4 (BLOCKER) and K1 finished before the kill; K2 runs again, then K3
  });
});
