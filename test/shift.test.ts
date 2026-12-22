import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

  it("stops at until", async () => {
    const root = tmp();
    const deps = scoped(fakeDeps({ n: 3, markDir: join(root, "m") }));
    await planShift(cfgFor(root), deps, "S1");
    await runShift(cfgFor(root), deps, "S1", { until: Date.now() - 1000 });
    const { log } = openShift(join(root, "state"), "S1");
    expect(log.read().map((e) => e.type)).toEqual(["repo.planned", "shift.planned", "shift.start", "shift.end"]);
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
