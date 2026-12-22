import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createWorkQueue, type WorkQueue } from "@future-agi/omega-core";
import type { Baseline, CheckName, CheckResult } from "./checks.js";
import type { Config, Target } from "./config.js";
import { createLog, type Log } from "./log.js";
import { type Crew, type PipelineDeps, processIssue } from "./pipeline.js";
import { reapChildren, setChildRegistry } from "./proc.js";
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
    resetClean(dir: string): Promise<void>;
  };
  checks: (dir: string, names: readonly CheckName[]) => Promise<Partial<Record<CheckName, CheckResult>>>;
  baseline: (dir: string) => Promise<Baseline>;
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
export type ShiftMeta = {
  shiftId: string;
  startedAt: string;
  branch: string;
  repos: Record<string, RepoMeta>;
  /** Targets that were looked at and will not be worked on, with the reason. */
  skippedRepos?: Record<string, string>;
  planComplete?: boolean;
  anchors?: Record<string, string>;
};

const SEVERITY = ["BLOCKER", "CRITICAL", "MAJOR", "MINOR", "INFO"];
const WORKER = "shift";
export const LEASE_MS = 2 * 60 * 60 * 1000;
const RETRY_MS = 60_000;
const TIRION_TIMEOUT_S = 600;

function writeAtomic(path: string, text: string) {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}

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
    childDir: join(dir, "children"),
    meta: (): ShiftMeta => JSON.parse(readFileSync(metaPath, "utf8")) as ShiftMeta,
    saveMeta: (m: ShiftMeta) => writeAtomic(metaPath, `${JSON.stringify(m, null, 2)}\n`)
  };
}

function shiftLog(cfg: Config, shiftId: string): Log {
  return createLog(join(cfg.stateDir, shiftId, "log.jsonl"), cfg.secrets);
}

export const branchFor = (shiftId: string) => `graveyard-shift/${shiftId}`;
const repoUrl = (t: Target) => (t.deployKey ? `git@github.com:rimurut12x-droid/${t.repo}.git` : `https://github.com/rimurut12x-droid/${t.repo}.git`);

export function orderIssues(issues: SonarIssue[]): SonarIssue[] {
  const rank = (s: string) => {
    const i = SEVERITY.indexOf(s);
    return i < 0 ? SEVERITY.length : i;
  };
  return [...issues].sort((a, b) => rank(a.severity) - rank(b.severity) || a.file.localeCompare(b.file) || (a.line ?? 0) - (b.line ?? 0));
}

/** Plans each target once. Safe to call again after a crash: finished targets are kept, failed ones retried. */
export async function planShift(cfg: Config, deps: ShiftDeps, shiftId: string): Promise<void> {
  const s = openShift(cfg.stateDir, shiftId);
  try {
    const branch = branchFor(shiftId);
    const meta: ShiftMeta = existsSync(s.metaPath)
      ? s.meta()
      : { shiftId, startedAt: new Date().toISOString(), branch, repos: {}, skippedRepos: {}, anchors: {} };
    if (meta.planComplete) return;
    meta.skippedRepos ??= {};
    meta.anchors ??= {};
    const log = shiftLog(cfg, shiftId);
    for (const t of cfg.targets) {
      if (meta.repos[t.repo] || meta.skippedRepos[t.repo]) continue;
      try {
        const dir = join(cfg.workDir, t.repo);
        await deps.git.prepareClone({ url: repoUrl(t), dir, deployKey: t.deployKey || undefined, branch });
        const base = await deps.baseline(dir);
        if (base.installFailed || !base.gate.includes("test")) {
          const reason = base.installFailed ? "npm install failed" : "no passing test command on main";
          meta.skippedRepos[t.repo] = reason;
          s.saveMeta(meta);
          log.append({ type: "repo.excluded", repo: t.repo, reason, detail: base.installTail ?? base.excluded.map((e) => `${e.name}: ${e.tail.slice(-300)}`).join(" | ") });
          continue;
        }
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
        meta.anchors[t.repo] = await deps.git.head(dir);
        s.saveMeta(meta);
        log.append({ type: "repo.planned", repo: t.repo, openIssues: all.length, planned: picked.length, gate: base.gate, excluded: base.excluded.map((e) => e.name), before: { counts, gate: gate.status } });
      } catch (err) {
        log.append({ type: "repo.plan_failed", repo: t.repo, error: String((err as Error)?.message ?? err).slice(0, 500) });
      }
    }
    meta.planComplete = true;
    s.saveMeta(meta);
    log.append({ type: "shift.planned", shiftId, repos: Object.keys(meta.repos), skipped: meta.skippedRepos, jobs: s.queue.size() });
  } finally {
    s.queue.close?.();
  }
}

async function finishRepo(cfg: Config, deps: ShiftDeps, s: ReturnType<typeof openShift>, log: Log, repo: string): Promise<void> {
  const r = s.meta().repos[repo];
  if (!r || r.finishedAt) return;
  const last = new Map<string, string>();
  for (const e of log.read()) if (e.type === "issue.done" && e.repo === repo) last.set(String(e.issue), (e.outcome as { kind?: string })?.kind ?? "");
  const kept = [...last.values()].filter((k) => k === "kept").length;
  let pushed = false;
  if (kept > 0) {
    try {
      await deps.git.restore(r.dir, r.branch, s.meta().anchors?.[repo] ?? "HEAD");
      await deps.git.pushBranch(r.dir, r.branch);
      pushed = true;
    } catch (err) {
      log.append({ type: "repo.push_failed", repo, error: String(err).slice(0, 500) });
    }
  }
  const scan = pushed ? await deps.runScan({ dir: r.dir, projectKey: r.projectKey, org: cfg.sonarOrg, branch: r.branch, token: cfg.env.SONAR_TOKEN ?? "" }) : { ok: false, output: "" };
  let after: RepoMeta["after"];
  try {
    const branch = pushed && scan.ok ? r.branch : undefined;
    if (branch || kept === 0) {
      const [counts, gate] = await Promise.all([deps.sonar.counts(r.projectKey, branch), deps.sonar.gate(r.projectKey, branch)]);
      after = { counts, gate, scanOk: scan.ok };
    }
  } catch (err) {
    log.append({ type: "repo.after_failed", repo, error: String(err).slice(0, 500) });
  }
  const fresh = s.meta();
  fresh.repos[repo] = { ...fresh.repos[repo], after, finishedAt: new Date().toISOString() };
  s.saveMeta(fresh);
  log.append({
    type: "repo.finished",
    repo,
    kept,
    branch: r.branch,
    pushed,
    scanOk: pushed ? scan.ok : undefined,
    scanTail: pushed && !scan.ok ? scan.output.slice(-1500) : undefined,
    after: after ? { counts: after.counts, gate: after.gate.status } : undefined
  });
}

const repoOpen = (queue: WorkQueue, repo: string) =>
  queue.list().some((i) => i.tenantId === repo && (i.state === "queued" || i.state === "leased"));

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Payload = { repo: string; issue: SonarIssue; hint?: string };
const fingerprint = (i: SonarIssue) => `${i.rule}|${i.file}|${i.message}`;
const REVERT_REASONS: Record<string, string> = {
  checks: "the repository checks failed after the change",
  verifier_rejected: "the verifier rejected the diff",
  no_change: "no file was changed",
  tirion_failed: "the edit run failed or timed out",
  scope: "files outside the issue file were changed"
};

/**
 * One patrol round after the queue drains: rescan SonarQube (the shift branch once it has been analysed,
 * else the default branch), queue issues not seen before (including ones our own fixes introduced),
 * and retry each reverted issue once with the reason it was reverted. Returns the number of new jobs.
 */
async function patrol(cfg: Config, deps: ShiftDeps, s: ReturnType<typeof openShift>, log: Log, round: number): Promise<number> {
  const items = s.queue.list();
  const outcome = new Map<string, { kind: string; reason?: string; detail?: string }>();
  const flagged = new Set<string>();
  for (const e of log.read()) {
    if (e.type === "issue.done") outcome.set(String(e.issue), e.outcome as { kind: string; reason?: string });
    if (e.type === "issue.referee_open") flagged.add(String(e.issue));
  }
  const perRepo: Record<string, { read: string; open: number; fresh: number; retries: number; stillOpen: number }> = {};
  let total = 0;
  for (const [repo, r] of Object.entries(s.meta().repos)) {
    const target = cfg.targets.find((t) => t.repo === repo);
    const mine = items.filter((i) => i.tenantId === repo).map((i) => ({ key: i.idempotencyKey, p: i.payload as unknown as Payload }));
    const branch = r.after?.scanOk ? r.branch : undefined;
    let open: SonarIssue[];
    try {
      open = await deps.sonar.issues(r.projectKey, branch);
    } catch (err) {
      log.append({ type: "repo.patrol_failed", repo, round, error: String((err as Error)?.message ?? err).slice(0, 500) });
      continue;
    }
    const tried = new Map<string, number>();
    for (const m of mine) if (!m.key.endsWith("#retry")) tried.set(fingerprint(m.p.issue), (tried.get(fingerprint(m.p.issue)) ?? 0) + 1);
    const seenNow = new Map<string, number>();
    let fresh = 0;
    let retries = 0;
    let stillOpen = 0;
    const cap = target?.maxIssues ?? 40;
    for (const issue of orderIssues(open)) {
      const fp = fingerprint(issue);
      const n = (seenNow.get(fp) ?? 0) + 1;
      seenNow.set(fp, n);
      if (n > (tried.get(fp) ?? 0)) {
        if (fresh >= cap) continue;
        s.queue.enqueue({ tenantId: repo, idempotencyKey: issue.key, kind: "issue", payload: { repo, issue }, maxAttempts: 2 });
        fresh++;
        continue;
      }
      const prev = mine.find((m) => !m.key.endsWith("#retry") && fingerprint(m.p.issue) === fp && n === 1);
      if (!prev) continue;
      const last = outcome.get(prev.key);
      if (last?.kind === "kept" && branch) {
        stillOpen++;
        if (!flagged.has(prev.key)) log.append({ type: "issue.referee_open", repo, round, issue: prev.key, rule: issue.rule, file: issue.file });
      }
      const retryKey = `${prev.key}#retry`;
      if (last?.kind !== "reverted" || mine.some((m) => m.key === retryKey)) continue;
      const why = REVERT_REASONS[last.reason ?? ""] ?? `it was reverted (${last.reason ?? "unknown"})`;
      const hint = `Previous attempt was reverted because ${why}. Try a different, smaller approach.`;
      s.queue.enqueue({ tenantId: repo, idempotencyKey: retryKey, kind: "issue", payload: { repo, issue: prev.p.issue, hint }, maxAttempts: 1 });
      retries++;
    }
    perRepo[repo] = { read: branch ?? "default branch", open: open.length, fresh, retries, stillOpen };
    if (fresh + retries > 0) {
      const m = s.meta();
      m.repos[repo] = { ...m.repos[repo], finishedAt: undefined };
      s.saveMeta(m);
      total += fresh + retries;
    }
  }
  log.append({ type: "shift.patrol", round, jobs: total, repos: perRepo });
  return total;
}

export async function runShift(cfg: Config, deps: ShiftDeps, shiftId: string, opts: { until?: number; patrolMs?: number }): Promise<void> {
  const s = openShift(cfg.stateDir, shiftId);
  const log = shiftLog(cfg, shiftId);
  const pidFile = join(s.dir, "shift.pid");
  // Kill Tirion / npm process groups a dead shift left behind before touching any clone.
  const reaped = reapChildren(s.childDir);
  setChildRegistry(s.childDir);
  writeFileSync(pidFile, String(process.pid));
  try {
    const leased = s.queue.list({ state: "leased" });
    if (leased.length > 0 || reaped > 0) {
      const done = s.queue.list({ state: "done" }).length;
      for (const item of leased) {
        try {
          if (item.leaseId) s.queue.fail(item.leaseId, "process died mid-issue", { retryInMs: 0 });
        } catch {
          s.queue.expireLeases({ now: Date.now() + LEASE_MS + 1 });
        }
      }
      log.append({ type: "shift.resumed", shiftId, inFlight: leased.map((i) => i.idempotencyKey).join(","), done, reapedChildren: reaped, pid: process.pid });
    } else {
      log.append({ type: "shift.start", shiftId, pid: process.pid, until: opts.until ? new Date(opts.until).toISOString() : undefined });
    }

    const meta = s.meta();
    const anchors = {
      get: (repo: string) => s.meta().anchors?.[repo],
      set: (repo: string, sha: string) => {
        const m = s.meta();
        m.anchors = { ...(m.anchors ?? {}), [repo]: sha };
        s.saveMeta(m);
      }
    };
    const pipeline: PipelineDeps = {
      crew: deps.crew,
      tirion: deps.tirion,
      git: deps.git,
      checks: deps.checks,
      log,
      tirionTimeoutS: TIRION_TIMEOUT_S,
      secrets: cfg.secrets,
      anchors
    };

    let deadline = false;
    for (;;) {
      if (opts.until !== undefined && Date.now() >= opts.until) {
        deadline = true;
        break;
      }
      for (const repo of Object.keys(meta.repos)) if (!repoOpen(s.queue, repo)) await finishRepo(cfg, deps, s, log, repo);
      const lease = s.queue.lease(WORKER);
      if (!lease) {
        const waiting = s.queue.list({ state: "queued" });
        if (waiting.length === 0) {
          if (opts.until === undefined || !opts.patrolMs) break;
          // Queue drained before the deadline: wrap up, wait, then patrol for new or retryable issues.
          for (const repo of Object.keys(s.meta().repos)) if (!repoOpen(s.queue, repo)) await finishRepo(cfg, deps, s, log, repo);
          await sleep(Math.max(0, Math.min(opts.patrolMs, opts.until - Date.now())));
          if (Date.now() >= opts.until) continue;
          const round = log.read().filter((e) => e.type === "shift.patrol").length + 1;
          await patrol(cfg, deps, s, log, round);
          continue;
        }
        const next = Math.min(...waiting.map((i) => i.notBefore ?? Date.now()));
        await sleep(Math.max(250, Math.min(next - Date.now(), 30_000)));
        continue;
      }
      const { repo, issue, hint } = lease.item.payload as unknown as Payload;
      const r = meta.repos[repo];
      try {
        await processIssue({ repo, dir: r.dir, branch: r.branch, issue, gate: r.gate, hint }, pipeline);
        s.queue.complete(lease.leaseId);
      } catch (err) {
        log.append({ type: "issue.error", repo, issue: issue.key, error: String((err as Error)?.stack ?? err).slice(0, 1500) });
        try {
          await deps.git.restore(r.dir, r.branch, anchors.get(repo) ?? "HEAD");
        } catch {
          // the next attempt restores again
        }
        s.queue.fail(lease.leaseId, String((err as Error)?.message ?? err).slice(0, 500), { retryInMs: RETRY_MS });
      }
    }
    // At the deadline every repo is wrapped up (kept work pushed and analysed); otherwise only drained ones.
    for (const repo of Object.keys(meta.repos)) if (deadline || !repoOpen(s.queue, repo)) await finishRepo(cfg, deps, s, log, repo);
    const all = s.queue.list();
    log.append({
      type: "shift.end",
      shiftId,
      reason: deadline ? "deadline" : "queue empty",
      done: all.filter((i) => i.state === "done").length,
      dead: s.queue.listDead().length,
      left: all.filter((i) => i.state === "queued" || i.state === "leased").length
    });
  } finally {
    setChildRegistry(undefined);
    s.queue.close?.();
    rmSync(pidFile, { force: true });
  }
}
