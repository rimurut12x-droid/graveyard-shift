import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { allPassed, type CheckName, type CheckResult } from "./checks.js";
import type { Log } from "./log.js";
import type { SonarIssue } from "./sonar.js";
import { fixPrompt, type TirionResult } from "./tirion.js";

export type RevertReason = "checks" | "scope" | "no_change" | "tirion_failed" | "verifier_rejected" | "secret";
export type Outcome =
  | { kind: "kept"; sha: string; files: string[]; recovered?: boolean }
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
    restore(dir: string, branch: string, sha: string): Promise<void>;
    head(dir: string): Promise<string>;
    currentBranch(dir: string): Promise<string>;
    findCommit(dir: string, issueKey: string): Promise<string>;
    changedFiles(dir: string, base?: string): Promise<string[]>;
    diffText(dir: string, base?: string): Promise<string>;
    commitAll(dir: string, message: string): Promise<string>;
  };
  secrets: readonly string[];
  /** Last known-good sha per repo (plan point or last kept commit). Everything after it is unchecked. */
  anchors: { get(repo: string): string | undefined; set(repo: string, sha: string): void };
  checks: (dir: string, names: readonly CheckName[]) => Promise<Partial<Record<CheckName, CheckResult>>>;
  log: Log;
  tirionTimeoutS: number;
};

export type IssueJob = { repo: string; dir: string; branch: string; issue: SonarIssue; gate: CheckName[]; hint?: string };

const SECRET_LIKE = /\b(sqp|squ|sqa)_[A-Za-z0-9]{16,}|\bsk-or-[A-Za-z0-9-]{16,}|\bsk-ant-[A-Za-z0-9-]{16,}|\bghp_[A-Za-z0-9]{20,}/;
export function containsSecret(diff: string, secrets: readonly string[]): boolean {
  const added = diff
    .split("\n")
    .filter((l) => l.startsWith("+") && !l.startsWith("+++"))
    .join("\n");
  return secrets.some((s) => s.trim().length >= 8 && added.includes(s)) || SECRET_LIKE.test(added);
}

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

/** Only the issue's own file may change: tests, manifests and other files are off limits. */
export function inScope(issueFile: string, files: string[]): boolean {
  return files.length === 1 && files[0] === issueFile && !FORBIDDEN.test(issueFile);
}

export async function processIssue(job: IssueJob, deps: PipelineDeps): Promise<Outcome> {
  const { issue, dir } = job;
  const at = { repo: job.repo, issue: issue.key, rule: issue.rule, file: issue.file };
  const finish = (outcome: Outcome) => {
    deps.log.append({ type: "issue.done", ...at, outcome });
    return outcome;
  };
  let base = "";
  const revert = async (reason: RevertReason, detail: string) => {
    await deps.git.restore(dir, job.branch, base);
    return finish({ kind: "reverted", reason, detail });
  };

  deps.log.append({ type: "issue.start", ...at, severity: issue.severity, message: issue.message, line: issue.line });
  await deps.git.restore(dir, job.branch, "HEAD");
  // A previous process may have committed this fix and died before the queue recorded it.
  const already = await deps.git.findCommit(dir, issue.key);
  if (already) {
    deps.anchors.set(job.repo, already);
    return finish({ kind: "kept", sha: already, files: [], recovered: true });
  }
  // Drop anything after the last known-good point, e.g. a commit Tirion made before the process died.
  await deps.git.restore(dir, job.branch, deps.anchors.get(job.repo) ?? "HEAD");
  base = await deps.git.head(dir);

  const path = join(dir, issue.file);
  if (!existsSync(path)) return finish({ kind: "skipped", reason: "file_missing" });
  const snippet = snippetAround(readFileSync(path, "utf8"), issue.line);

  const triage = await deps.crew.triage(issue, snippet);
  deps.log.append({ type: "issue.triage", ...at, ...triage });
  if (!triage.attempt) return finish({ kind: "skipped", reason: triage.reason });

  const t = await deps.tirion({ dir, prompt: fixPrompt(issue, triage.brief, job.hint), timeoutS: deps.tirionTimeoutS });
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
  // Exit 1 often means Tirion's own self-check failed on errors that were already there; its edit still
  // faces our gates (scope, checks, verifier). Timeouts and lost runs are never trusted.
  if (t.outcome !== "ok" && t.outcome !== "failed") return revert("tirion_failed", `${t.outcome} (exit ${t.exitCode})`);

  if ((await deps.git.head(dir)) !== base || (await deps.git.currentBranch(dir)) !== job.branch) {
    deps.log.append({ type: "issue.gate", ...at, files: [], scope: false, checks: {}, note: "Tirion moved HEAD or switched branch" });
    return revert("scope", "Tirion committed or switched branch itself");
  }
  const files = await deps.git.changedFiles(dir, base);
  if (files.length === 0) {
    deps.log.append({ type: "issue.gate", ...at, files, scope: true, checks: {} });
    if (t.outcome === "failed") return revert("tirion_failed", `failed (exit ${t.exitCode})`);
    return revert("no_change", "Tirion changed nothing");
  }
  if (!inScope(issue.file, files)) {
    deps.log.append({ type: "issue.gate", ...at, files, scope: false, checks: {} });
    return revert("scope", `changed ${files.join(", ")}`);
  }
  const before = await deps.git.diffText(dir, base);
  if (containsSecret(before, deps.secrets)) {
    deps.log.append({ type: "issue.gate", ...at, files, scope: true, checks: {}, note: "secret in diff" });
    return revert("secret", "the change contains a credential");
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

  const diff = await deps.git.diffText(dir, base);
  if (diff !== before) return revert("checks", "the tree changed while the checks ran");
  const verdict = await deps.crew.verify(issue, diff.slice(0, 20_000));
  deps.log.append({ type: "issue.verify", ...at, ...verdict, diffLines: diff.split("\n").length });
  if (!verdict.approve) return revert("verifier_rejected", verdict.reason);
  if ((await deps.git.diffText(dir, base)) !== before) return revert("checks", "the tree changed after the checks");

  const sha = await deps.git.commitAll(dir, `fix(sonar): ${issue.rule} in ${issue.file}\n\nSonarQube issue ${issue.key}: ${issue.message}\nFixed by Tirion, checked by Graveyard Shift.`);
  deps.anchors.set(job.repo, sha);
  return finish({ kind: "kept", sha, files });
}
