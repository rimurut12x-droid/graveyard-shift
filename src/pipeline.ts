import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { allPassed, type CheckName, type CheckResult } from "./checks.js";
import type { Log } from "./log.js";
import type { SonarIssue } from "./sonar.js";
import { fixPrompt, type TirionResult } from "./tirion.js";

export type RevertReason = "checks" | "scope" | "no_change" | "tirion_failed" | "verifier_rejected";
export type Outcome =
  | { kind: "kept"; sha: string; files: string[] }
  | { kind: "reverted"; reason: RevertReason; detail: string }
  | { kind: "skipped"; reason: string };

export type Crew = {
  triage(issue: SonarIssue, snippet: string): Promise<{ attempt: boolean; brief: string; reason: string }>;
  verify(issue: SonarIssue, diff: string): Promise<{ approve: boolean; reason: string }>;
};

export type PipelineDeps = {
  crew: Crew;
  tirion: (opts: { dir: string; prompt: string; timeoutS: number }) => Promise<TirionResult>;
  git: {
    resetClean(dir: string): Promise<void>;
    changedFiles(dir: string): Promise<string[]>;
    diffText(dir: string): Promise<string>;
    commitAll(dir: string, message: string): Promise<string>;
  };
  checks: (dir: string, names: readonly CheckName[]) => Promise<Partial<Record<CheckName, CheckResult>>>;
  log: Log;
  tirionTimeoutS: number;
};

export type IssueJob = { repo: string; dir: string; issue: SonarIssue; gate: CheckName[] };

const FORBIDDEN = /(^|\/)(package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/;

export function snippetAround(text: string, line: number | undefined, radius = 15): string {
  const lines = text.split("\n");
  const at = line === undefined ? 1 : line;
  const from = Math.max(1, at - radius);
  const to = Math.min(lines.length, line === undefined ? 40 : at + radius);
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(`${String(i).padStart(5)}| ${lines[i - 1]}`);
  return out.join("\n");
}

/** The issue file, plus at most one test file next to it for the same module. */
export function inScope(issueFile: string, files: string[]): boolean {
  const stem = basename(issueFile, extname(issueFile));
  const dir = dirname(issueFile);
  const extra = files.filter((f) => f !== issueFile);
  if (files.some((f) => FORBIDDEN.test(f))) return false;
  if (extra.length > 1) return false;
  if (extra.length === 0) return true;
  const other = extra[0];
  return dirname(other) === dir && new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.(test|spec)\\.`).test(basename(other));
}

export async function processIssue(job: IssueJob, deps: PipelineDeps): Promise<Outcome> {
  const { issue, dir } = job;
  const at = { repo: job.repo, issue: issue.key, rule: issue.rule, file: issue.file };
  const finish = (outcome: Outcome) => {
    deps.log.append({ type: "issue.done", ...at, outcome });
    return outcome;
  };
  const revert = async (reason: RevertReason, detail: string) => {
    await deps.git.resetClean(dir);
    return finish({ kind: "reverted", reason, detail });
  };

  deps.log.append({ type: "issue.start", ...at, severity: issue.severity, message: issue.message, line: issue.line });
  await deps.git.resetClean(dir);

  const path = join(dir, issue.file);
  if (!existsSync(path)) return finish({ kind: "skipped", reason: "file_missing" });
  const snippet = snippetAround(readFileSync(path, "utf8"), issue.line);

  const triage = await deps.crew.triage(issue, snippet);
  deps.log.append({ type: "issue.triage", ...at, ...triage });
  if (!triage.attempt) return finish({ kind: "skipped", reason: triage.reason });

  const t = await deps.tirion({ dir, prompt: fixPrompt(issue, triage.brief), timeoutS: deps.tirionTimeoutS });
  deps.log.append({
    type: "issue.tirion",
    ...at,
    outcome: t.outcome,
    exitCode: t.exitCode,
    ms: t.ms,
    sessionId: t.sessionId,
    usage: t.usage,
    finalText: t.finalText.slice(0, 2000)
  });
  if (t.outcome !== "ok") return revert("tirion_failed", `${t.outcome} (exit ${t.exitCode})`);

  const files = await deps.git.changedFiles(dir);
  if (files.length === 0) {
    deps.log.append({ type: "issue.gate", ...at, files, scope: true, checks: {} });
    return revert("no_change", "Tirion changed nothing");
  }
  if (!inScope(issue.file, files)) {
    deps.log.append({ type: "issue.gate", ...at, files, scope: false, checks: {} });
    return revert("scope", `changed ${files.join(", ")}`);
  }
  const checks = await deps.checks(dir, job.gate);
  const passed = allPassed(checks);
  deps.log.append({
    type: "issue.gate",
    ...at,
    files,
    scope: true,
    checks: Object.fromEntries(Object.entries(checks).map(([k, v]) => [k, { ok: v?.ok, ms: v?.ms }]))
  });
  if (!passed) {
    const failed = Object.entries(checks).filter(([, v]) => !v?.ok);
    return revert("checks", failed.map(([k, v]) => `${k}: ${v?.tail.split("\n").slice(-5).join(" | ")}`).join("; "));
  }

  const diff = await deps.git.diffText(dir);
  const verdict = await deps.crew.verify(issue, diff.slice(0, 20_000));
  deps.log.append({ type: "issue.verify", ...at, ...verdict, diffLines: diff.split("\n").length });
  if (!verdict.approve) return revert("verifier_rejected", verdict.reason);

  const sha = await deps.git.commitAll(dir, `fix(sonar): ${issue.rule} in ${issue.file}\n\nSonarQube issue ${issue.key}: ${issue.message}\nFixed by Tirion, checked by Graveyard Shift.`);
  return finish({ kind: "kept", sha, files });
}
