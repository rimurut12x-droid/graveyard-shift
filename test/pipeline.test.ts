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

function setup(
  over: {
    files?: string[];
    checksOk?: boolean;
    approve?: boolean;
    attempt?: boolean;
    tirionOk?: boolean;
    found?: string;
    movedHead?: boolean;
    diffs?: string[];
    anchor?: string;
  } = {}
) {
  const dir = mkdtempSync(join(tmpdir(), "gs-pipe-"));
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "a.ts"), "let x = 1;\nx = 2;\nexport const y = 3;\n");
  const log = createLog(join(dir, "log.jsonl"), []);
  let headCalls = 0;
  let diffCalls = 0;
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
      restore: vi.fn(async () => {}),
      head: vi.fn(async () => (over.movedHead && headCalls++ > 0 ? "moved" : "base0")),
      currentBranch: vi.fn(async () => "gs"),
      findCommit: vi.fn(async () => over.found ?? ""),
      changedFiles: vi.fn(async () => over.files ?? ["src/a.ts"]),
      diffText: vi.fn(async () => (over.diffs ? over.diffs[Math.min(diffCalls++, over.diffs.length - 1)] : "-x = 2;")),
      commitAll: vi.fn(async () => "abc1234")
    },
    secrets: ["sk-or-SECRET"],
    anchors: { get: vi.fn(() => over.anchor), set: vi.fn() },
    checks: vi.fn(async () => ({ test: { ok: over.checksOk ?? true, ms: 1, tail: "" } })),
    log,
    tirionTimeoutS: 600
  };
  const job = { repo: "r", dir, branch: "gs", issue, gate: ["test" as const] };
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
    const resetOrder = vi.mocked(deps.git.restore).mock.invocationCallOrder[0];
    const triageOrder = vi.mocked(deps.crew.triage).mock.invocationCallOrder[0];
    expect(resetOrder).toBeLessThan(triageOrder);
  });

  it("reverts when Tirion touched another file", async () => {
    const { deps, job } = setup({ files: ["src/a.ts", "src/b.ts"] });
    const out = await processIssue(job, deps);
    expect(out).toMatchObject({ kind: "reverted", reason: "scope" });
    expect(deps.git.commitAll).not.toHaveBeenCalled();
    expect(vi.mocked(deps.git.restore).mock.calls.at(-1)).toEqual([job.dir, "gs", "base0"]);
  });

  it("reverts when Tirion touched package.json", async () => {
    const { deps, job } = setup({ files: ["src/a.ts", "package.json"] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "scope" });
  });

  it("restores to the recorded anchor, dropping an unchecked commit left by a killed Tirion", async () => {
    const { deps, job } = setup({ anchor: "anchor9" });
    await processIssue(job, deps);
    expect(vi.mocked(deps.git.restore).mock.calls[1]).toEqual([job.dir, "gs", "anchor9"]);
  });

  it("records the new anchor after a kept commit", async () => {
    const { deps, job } = setup();
    await processIssue(job, deps);
    expect(deps.anchors.set).toHaveBeenCalledWith("r", "abc1234");
  });

  it("a recovered commit becomes the anchor", async () => {
    const { deps, job } = setup({ found: "fff0000" });
    await processIssue(job, deps);
    expect(deps.anchors.set).toHaveBeenCalledWith("r", "fff0000");
  });

  it("reverts when Tirion also edited the sibling test file", async () => {
    const { deps, job } = setup({ files: ["src/a.ts", "src/a.test.ts"] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "scope" });
  });

  it("a commit already made for this issue (killed before the queue heard) counts as kept, no rerun", async () => {
    const { deps, job, log } = setup({ found: "fff0000" });
    expect(await processIssue(job, deps)).toEqual({ kind: "kept", sha: "fff0000", files: [], recovered: true });
    expect(deps.tirion).not.toHaveBeenCalled();
    expect(log.read().at(-1)?.type).toBe("issue.done");
  });

  it("reverts to the base sha when Tirion moved HEAD", async () => {
    const { deps, job } = setup({ movedHead: true });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "scope" });
    expect(deps.git.commitAll).not.toHaveBeenCalled();
    expect(vi.mocked(deps.git.restore).mock.calls.at(-1)).toEqual([job.dir, "gs", "base0"]);
  });

  it("reverts when the tree changed between the checks and the commit", async () => {
    const { deps, job } = setup({ diffs: ["-x = 2;", "-x = 2;\n+evil()"] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "checks" });
    expect(deps.git.commitAll).not.toHaveBeenCalled();
  });

  it("reverts a diff that contains a secret", async () => {
    const { deps, job } = setup({ diffs: ["+const k = 'sk-or-SECRET';"] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "secret" });
    expect(deps.crew.verify).not.toHaveBeenCalled();
  });

  it("reverts when a gate check fails", async () => {
    const { deps, job } = setup({ checksOk: false });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "checks" });
  });

  it("reverts on no change", async () => {
    const { deps, job } = setup({ files: [] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "no_change" });
  });

  it("reverts when Tirion fails without changing anything", async () => {
    const { deps, job } = setup({ tirionOk: false, files: [] });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "reverted", reason: "tirion_failed" });
  });

  it("an edit Tirion made before exiting 1 still goes through the gates", async () => {
    const { deps, job, crew } = setup({ tirionOk: false });
    expect(await processIssue(job, deps)).toMatchObject({ kind: "kept" });
    expect(crew.verify).toHaveBeenCalled();
  });

  it("a timed-out Tirion run is reverted even with a diff", async () => {
    const { deps, job } = setup({});
    deps.tirion = async () => ({ outcome: "timeout", finalText: "", exitCode: 143, stderrTail: "", ms: 1 });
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
