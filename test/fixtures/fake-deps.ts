import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShiftDeps } from "../../src/shift.js";
import type { SonarIssue } from "../../src/sonar.js";

export const issues = (n: number): SonarIssue[] =>
  Array.from({ length: n }, (_, i) => ({
    key: `K${i + 1}`,
    rule: "typescript:S1854",
    severity: i === n - 1 ? "BLOCKER" : "MAJOR",
    type: "CODE_SMELL",
    message: "m",
    component: `p:src/f${i + 1}.ts`,
    file: `src/f${i + 1}.ts`,
    line: 1
  }));

/** Fully fake dependencies. `hangOn` makes Tirion hang forever on that issue key (the crash target). */
export function fakeDeps(opts: { n: number; hangOn?: string; markDir: string }): ShiftDeps & { calls: Record<string, number> } {
  const calls: Record<string, number> = { push: 0, scan: 0, tirion: 0 };
  mkdirSync(opts.markDir, { recursive: true });
  return {
    calls,
    sonar: {
      issues: async () => issues(opts.n),
      gate: async (_k, branch) => ({ status: branch ? "OK" : "ERROR", conditions: [] }),
      lastAnalysis: async () => new Date().toISOString(),
      counts: async (_k, branch) => ({ bugs: 0, vulnerabilities: 0, code_smells: branch ? 1 : opts.n, security_hotspots: 0 })
    },
    runScan: async () => {
      calls.scan++;
      return { ok: true, output: "" };
    },
    crew: {
      triage: async () => ({ attempt: true, brief: "b", reason: "r" }),
      verify: async () => ({ approve: true, reason: "ok" })
    },
    tirion: async ({ prompt }) => {
      calls.tirion++;
      const key = /issue (K\d+)/.exec(prompt)?.[1];
      if (key && key === opts.hangOn && !existsSync(join(opts.markDir, "resumed"))) {
        writeFileSync(join(opts.markDir, "hanging"), key);
        await new Promise(() => setInterval(() => {}, 1000)); // keep the process alive until SIGKILL
      }
      return { outcome: "ok", finalText: "ok", exitCode: 0, stderrTail: "", ms: 1 };
    },
    git: {
      prepareClone: async ({ dir }) => {
        mkdirSync(join(dir, "src"), { recursive: true });
        for (let i = 1; i <= opts.n; i++) writeFileSync(join(dir, "src", `f${i}.ts`), "let x = 1;\n");
      },
      restore: async () => {},
      resetClean: async () => {},
      head: async () => "base0",
      currentBranch: async () => "graveyard-shift/S1",
      findCommit: async () => "",
      changedFiles: async () => ["__FILE__"],
      diffText: async () => "d",
      commitAll: async () => "abc1234",
      pushBranch: async () => {
        calls.push++;
      }
    },
    checks: async () => ({ test: { ok: true, ms: 1, tail: "" } }),
    baseline: async () => ({ gate: ["test"], excluded: [], installFailed: false })
  };
}
