import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createLog } from "../src/log.js";
import { type Crew, type PipelineDeps, processIssue } from "../src/pipeline.js";
import type { SonarIssue } from "../src/sonar.js";

const issue: SonarIssue = {
  key: "K1",
  rule: "typescript:S1854",
  severity: "MAJOR",
  type: "CODE_SMELL",
  message: "Remove this useless assignment",
  component: "p:src/a.ts",
  file: "src/a.ts",
  line: 2
};

function setup(over: { files?: string[]; checksOk?: boolean; approve?: boolean; attempt?: boolean; tirionOk?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "gs-pipe-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.ts"), "let x = 1;\nx = 2;\nexport const y = 3;\n");
  const log = createLog(join(dir, "log.jsonl"), []);
  const crew: Crew = {
    triage: vi.fn(async () => ({ attempt: over.attempt ?? true, brief: "remove dead store", reason: "simple" })),
    verify: vi.fn(async () => ({ approve: over.approve ?? true, reason: "looks right" }))
  };
  const deps: PipelineDeps = {
    crew,
    tirion: vi.fn(async () => ({
      outcome: over.tirionOk === false ? ("failed" as const) : ("ok" as const),
      finalText: "done",
      exitCode: over.tirionOk === false ? 1 : 0,
      stderrTail: "",
      ms: 5
    })),
    git: {
      resetClean: vi.fn(async () => {}),
      changedFiles: vi.fn(async () => over.files ?? ["src/a.ts"]),
      diffText: vi.fn(async () => "-x = 2;"),
      commitAll: vi.fn(async () => "abc1234")
    },
    checks: vi.fn(async () => ({ test: { ok: over.checksOk ?? true, ms: 1, tail: "" } })),
    log,
    tirionTimeoutS: 600
  };
  const job = { repo: "r", dir, issue, gate: ["test" as const] };
  return { deps, job, log, crew };
}

describe("processIssue", () => {
  it("keeps a change that passes checks and scope and is approved", async () => {
    const { deps, job, log } = setup();
    const out = await processIssue(job, deps);
    expect(out).toEqual({ kind: "kept", sha: "abc1234", files: ["src/a.ts"] });
    expect(deps.git.commitAll).toHaveBeenCalledOnce();
    expect(log.read().map((e) => e.type)).toEqual([
      "issue.start",
      "issue.triage",
      "issue.tirion",
      "issue.gate",
      "issue.verify",
      "issue.done"
    ]);
  });

  it("resets the tree before anything else", async () => {
    const { deps, job } = setup();
    await processIssue(job, deps);
    const resetOrder = vi.mocked(deps.git.resetClean).mock.invocationCallOrder[0];
    const triageOrder = vi.mocked(deps.crew.triage).mock.invocationCallOrder[0];
    expect(resetOrder).toBeLessThan(triageOrder);
  });

  it("reverts when Tirion touched another file", async () => {
    const { deps, job } = setup({ files: ["src/a.ts", "src/b.ts"] });
    const out = await processIssue(job, deps);
    expect(out).toMatchObject({ kind: "reverted", reason: "scope" });
    expect(deps.git.commitAll).not.toHaveBeenCalled();
    expect(deps.git.resetClean).toHaveBeenCalledTimes(2);
  });

  it("reverts when Tirion touched package.json", async () => {
    const { deps, job } = setup({ files: ["src/a.ts", "package.json"] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "scope" });
  });

  it("allows the issue file plus its sibling test file", async () => {
    const { deps, job } = setup({ files: ["src/a.ts", "src/a.test.ts"] });
    expect((await processIssue(job, deps)).kind).toBe("kept");
  });

  it("reverts when a gate check fails", async () => {
    const { deps, job } = setup({ checksOk: false });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "checks" });
  });

  it("reverts on no change", async () => {
    const { deps, job } = setup({ files: [] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "no_change" });
  });

  it("reverts when Tirion fails", async () => {
    const { deps, job } = setup({ tirionOk: false });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "tirion_failed" });
  });

  it("verifier cannot keep a change that failed checks", async () => {
    const { deps, job, crew } = setup({ checksOk: false, approve: true });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "checks" });
    expect(crew.verify).not.toHaveBeenCalled();
  });

  it("reverts when the verifier rejects", async () => {
    const { deps, job } = setup({ approve: false });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "verifier_rejected" });
  });

  it("skips when triage says no", async () => {
    const { deps, job } = setup({ attempt: false });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "skipped" });
    expect(deps.tirion).not.toHaveBeenCalled();
  });

  it("skips when the issue file is missing", async () => {
    const { deps, job } = setup();
    const out = await processIssue({ ...job, issue: { ...issue, file: "gone.ts" } }, deps);
    expect(out).toMatchObject({ kind: "skipped", reason: "file_missing" });
  });
});
