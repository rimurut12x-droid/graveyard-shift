import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWorkQueue, type WorkQueue } from "@future-agi/omega-core";
import type { CheckName, CheckResult } from "./checks.js";
import type { Config, Target } from "./config.js";
import { createLog, type Log } from "./log.js";
import { type Crew, type PipelineDeps, processIssue } from "./pipeline.js";
import type { Sonar, SonarCounts, SonarGate, SonarIssue } from "./sonar.js";
import type { TirionResult } from "./tirion.js";

export type ShiftDeps = {
  sonar: Sonar;
  runScan: (opts: { dir: string; projectKey: string; org: string; branch?: string; token: string }) => Promise<{ ok: boolean; output: string }>;
  crew: Crew;
  tirion: (opts: { dir: string; prompt: string; timeoutS: number }) => Promise<TirionResult>;
  git: PipelineDeps["git"] & {
    prepareClone(opts: { url: string; dir: string; deployKey?: string; branch: string }): Promise<void>;
    pushBranch(dir: string, branch: string): Promise<void>;
  };
  checks: (dir: string, names: readonly CheckName[]) => Promise<Partial<Record<CheckName, CheckResult>>>;
  baseline: (dir: string) => Promise<{ gate: CheckName[]; excluded: { name: CheckName; tail: string }[] }>;
};

export type RepoMeta = {
  repo: string;
  dir: string;
  branch: string;
  projectKey: string;
  gate: CheckName[];
  excluded: { name: CheckName; tail: string }[];
  planned: number;
  openIssues: number;
  before: { counts: SonarCounts; gate: SonarGate };
  after?: { counts: SonarCounts; gate: SonarGate; scanOk: boolean };
  finishedAt?: string;
};
export type ShiftMeta = { shiftId: string; startedAt: string; branch: string; repos: Record<string, RepoMeta> };

const SEVERITY = ["BLOCKER", "CRITICAL", "MAJOR", "MINOR", "INFO"];
const WORKER = "shift";
export const LEASE_MS = 2 * 60 * 60 * 1000;
const RETRY_MS = 60_000;
const TIRION_TIMEOUT_S = 600;

export function openShift(stateDir: string, shiftId: string) {
  const dir = join(stateDir, shiftId);
  mkdirSync(dir, { recursive: true });
  const queue: WorkQueue = createWorkQueue({ filePath: join(dir, "queue.jsonl"), leaseVisibilityMs: LEASE_MS });
  const log = createLog(join(dir, "log.jsonl"), []);
  const metaPath = join(dir, "meta.json");
  return {
    dir,
    queue,
    log,
    metaPath,
    meta: (): ShiftMeta => JSON.parse(readFileSync(metaPath, "utf8")) as ShiftMeta,
    saveMeta: (m: ShiftMeta) => writeFileSync(`${metaPath}`, `${JSON.stringify(m, null, 2)}\n`)
  };
}

function shiftLog(cfg: Config, shiftId: string): Log {
  return createLog(join(cfg.stateDir, shiftId, "log.jsonl"), cfg.secrets);
}

export const branchFor = (shiftId: string) => `graveyard-shift/${shiftId}`;
const repoUrl = (t: Target) => (t.deployKey ? `git@github.com:rimurut12x-droid/${t.repo}.git` : `https://github.com/rimurut12x-droid/${t.repo}.git`);

export function orderIssues(issues: SonarIssue[]): SonarIssue[] {
  return [...issues].sort((a, b) => {
    const s = SEVERITY.indexOf(a.severity) - SEVERITY.indexOf(b.severity);
    return s !== 0 ? s : a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0);
  });
}

export async function planShift(cfg: Config, deps: ShiftDeps, shiftId: string): Promise<void> {
  const s = openShift(cfg.stateDir, shiftId);
  try {
    if (existsSync(s.metaPath)) return;
    const log = shiftLog(cfg, shiftId);
    const branch = branchFor(shiftId);
    const meta: ShiftMeta = { shiftId, startedAt: new Date().toISOString(), branch, repos: {} };
    for (const t of cfg.targets) {
      const dir = join(cfg.workDir, t.repo);
      await deps.git.prepareClone({ url: repoUrl(t), dir, deployKey: t.deployKey || undefined, branch });
      const base = await deps.baseline(dir);
      const [counts, gate, all] = await Promise.all([
        deps.sonar.counts(t.sonarProjectKey),
        deps.sonar.gate(t.sonarProjectKey),
        deps.sonar.issues(t.sonarProjectKey)
      ]);
      const picked = orderIssues(all).slice(0, t.maxIssues);
      for (const issue of picked) {
        s.queue.enqueue({ tenantId: t.repo, idempotencyKey: issue.key, kind: "issue", payload: { repo: t.repo, issue }, maxAttempts: 2 });
      }
      meta.repos[t.repo] = {
        repo: t.repo,
        dir,
        branch,
        projectKey: t.sonarProjectKey,
        gate: base.gate,
        excluded: base.excluded,
        planned: picked.length,
        openIssues: all.length,
        before: { counts, gate }
      };
      log.append({ type: "repo.planned", repo: t.repo, openIssues: all.length, planned: picked.length, gate: base.gate, excluded: base.excluded.map((e) => e.name), before: { counts, gate: gate.status } });
    }
    s.saveMeta(meta);
    log.append({ type: "shift.planned", shiftId, repos: Object.keys(meta.repos), jobs: s.queue.size() });
  } finally {
    s.queue.close?.();
  }
}

async function finishRepo(cfg: Config, deps: ShiftDeps, s: ReturnType<typeof openShift>, log: Log, repo: string): Promise<void> {
  const meta = s.meta();
  const r = meta.repos[repo];
  if (!r || r.finishedAt) return;
  const kept = log.read().filter((e) => e.type === "issue.done" && e.repo === repo && (e.outcome as { kind?: string })?.kind === "kept").length;
  try {
    if (kept > 0) await deps.git.pushBranch(r.dir, r.branch);
  } catch (err) {
    log.append({ type: "repo.push_failed", repo, error: String(err).slice(0, 500) });
  }
  const scan = kept > 0 ? await deps.runScan({ dir: r.dir, projectKey: r.projectKey, org: cfg.sonarOrg, branch: r.branch, token: cfg.env.SONAR_TOKEN ?? "" }) : { ok: true, output: "" };
  let after: RepoMeta["after"];
  try {
    const branch = kept > 0 ? r.branch : undefined;
    const [counts, gate] = await Promise.all([deps.sonar.counts(r.projectKey, branch), deps.sonar.gate(r.projectKey, branch)]);
    after = { counts, gate, scanOk: scan.ok };
  } catch (err) {
    log.append({ type: "repo.after_failed", repo, error: String(err).slice(0, 500) });
  }
  const fresh = s.meta();
  fresh.repos[repo] = { ...fresh.repos[repo], after, finishedAt: new Date().toISOString() };
  s.saveMeta(fresh);
  log.append({ type: "repo.finished", repo, kept, branch: r.branch, scanOk: scan.ok, scanTail: scan.ok ? undefined : scan.output.slice(-1500), after: after ? { counts: after.counts, gate: after.gate.status } : undefined });
}

const repoOpen = (queue: WorkQueue, repo: string) =>
  queue.list().some((i) => i.tenantId === repo && (i.state === "queued" || i.state === "leased"));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function runShift(cfg: Config, deps: ShiftDeps, shiftId: string, opts: { until?: number }): Promise<void> {
  const s = openShift(cfg.stateDir, shiftId);
  const log = shiftLog(cfg, shiftId);
  const pidFile = join(s.dir, "shift.pid");
  writeFileSync(pidFile, String(process.pid));
  try {
    const leased = s.queue.list({ state: "leased" });
    if (leased.length > 0) {
      const done = s.queue.list({ state: "done" }).length;
      for (const item of leased) {
        try {
          if (item.leaseId) s.queue.fail(item.leaseId, "process died mid-issue", { retryInMs: 0 });
        } catch {
          s.queue.expireLeases({ now: Date.now() + LEASE_MS + 1 });
        }
      }
      log.append({ type: "shift.resumed", shiftId, inFlight: leased.map((i) => i.idempotencyKey).join(","), done, pid: process.pid });
    } else {
      log.append({ type: "shift.start", shiftId, pid: process.pid, until: opts.until ? new Date(opts.until).toISOString() : undefined });
    }

    const meta = s.meta();
    const pipeline: PipelineDeps = { crew: deps.crew, tirion: deps.tirion, git: deps.git, checks: deps.checks, log, tirionTimeoutS: TIRION_TIMEOUT_S };

    for (;;) {
      if (opts.until !== undefined && Date.now() >= opts.until) break;
      for (const repo of Object.keys(meta.repos)) if (!repoOpen(s.queue, repo)) await finishRepo(cfg, deps, s, log, repo);
      const lease = s.queue.lease(WORKER);
      if (!lease) {
        const waiting = s.queue.list({ state: "queued" });
        if (waiting.length === 0) break;
        const next = Math.min(...waiting.map((i) => i.notBefore ?? Date.now()));
        await sleep(Math.max(250, Math.min(next - Date.now(), 30_000)));
        continue;
      }
      const { repo, issue } = lease.item.payload as unknown as { repo: string; issue: SonarIssue };
      const r = meta.repos[repo];
      try {
        await processIssue({ repo, dir: r.dir, issue, gate: r.gate }, pipeline);
        s.queue.complete(lease.leaseId);
      } catch (err) {
        log.append({ type: "issue.error", repo, issue: issue.key, error: String((err as Error)?.stack ?? err).slice(0, 1500) });
        try {
          await deps.git.resetClean(r.dir);
        } catch {
          // the next attempt resets again
        }
        s.queue.fail(lease.leaseId, String((err as Error)?.message ?? err).slice(0, 500), { retryInMs: RETRY_MS });
      }
    }
    for (const repo of Object.keys(meta.repos)) if (!repoOpen(s.queue, repo)) await finishRepo(cfg, deps, s, log, repo);
    const all = s.queue.list();
    log.append({
      type: "shift.end",
      shiftId,
      done: all.filter((i) => i.state === "done").length,
      dead: s.queue.listDead().length,
      left: all.filter((i) => i.state === "queued" || i.state === "leased").length
    });
  } finally {
    s.queue.close?.();
    rmSync(pidFile, { force: true });
  }
}
