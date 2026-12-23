import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createLog, type LoggedEvent } from "./log.js";
import type { PullRequest } from "./github.js";
import type { RepoMeta, ShiftMeta } from "./shift.js";

type Outcome = { kind: "kept" | "reverted" | "skipped"; reason?: string; detail?: string; sha?: string };
export type RepoSummary = {
  repo: string;
  planned: number;
  openIssues: number;
  attempted: number;
  kept: number;
  skipped: number;
  reverted: Record<string, number>;
  gate: string[];
  excluded: string[];
  before: RepoMeta["before"];
  after?: RepoMeta["after"];
  compareUrl: string;
  pr?: PullRequest;
  keptList: { issue: string; rule: string; file: string; sha: string }[];
  revertedList: { issue: string; rule: string; file: string; reason: string; detail: string }[];
};
export type Summary = {
  shiftId: string;
  repos: RepoSummary[];
  totals: { repos: number; planned: number; attempted: number; kept: number; reverted: number; skipped: number };
  firstAt?: string;
  lastAt?: string;
  wallClock: string;
  timeline: { at: string; what: string }[];
  costUsd: number;
  tirionRuns: number;
  patrol: { rounds: number; found: number; retries: number; refereeOpen: number };
};
type PatrolRepo = { fresh?: number; retries?: number };

const SECRET_LIKE = /\b(sqp|squ|sqa)_[A-Za-z0-9]+|\bsk-or-[A-Za-z0-9-]+|\bsk-[A-Za-z0-9]{20,}/g;
const scrub = (s: string) => s.replace(SECRET_LIKE, "[redacted]");
const utc = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;

export function duration(ms: number): string {
  const min = Math.round(ms / 60_000);
  const h = Math.floor(min / 60);
  return h > 0 ? `${h} h ${min % 60} min` : `${min} min`;
}

function costOf(usage: unknown): number {
  if (!usage || typeof usage !== "object") return 0;
  const u = usage as Record<string, unknown>;
  for (const k of ["cost_usd", "costUsd", "cost", "total_cost_usd"]) if (typeof u[k] === "number") return u[k] as number;
  return 0;
}

export function summarize(events: LoggedEvent[], meta: ShiftMeta, supervisor: string[] = []): Summary {
  const patrols = events.filter((e) => e.type === "shift.patrol");
  const patrolRepo = (repo: string, k: keyof PatrolRepo) =>
    patrols.reduce((a, e) => a + Number((e.repos as Record<string, PatrolRepo> | undefined)?.[repo]?.[k] ?? 0), 0);
  const repos: RepoSummary[] = Object.values(meta.repos).map((r) => {
    // An issue re-run after a kill can finish twice: the last outcome is the true one.
    const lastByIssue = new Map<string, LoggedEvent>();
    for (const e of events) if (e.type === "issue.done" && e.repo === r.repo) lastByIssue.set(String(e.issue), e);
    const doneEvents = [...lastByIssue.values()];
    const s: RepoSummary = {
      repo: r.repo,
      planned: r.planned + patrolRepo(r.repo, "fresh"),
      openIssues: r.openIssues,
      attempted: 0,
      kept: 0,
      skipped: 0,
      reverted: {},
      gate: r.gate,
      excluded: r.excluded.map((e) => e.name),
      before: r.before,
      after: r.after,
      compareUrl: `https://github.com/rimurut12x-droid/${r.repo}/compare/main...${r.branch}`,
      pr: r.pr,
      keptList: [],
      revertedList: []
    };
    for (const e of doneEvents) {
      const o = e.outcome as Outcome;
      const base = { issue: String(e.issue), rule: String(e.rule), file: String(e.file) };
      if (o.kind === "kept") {
        s.kept++;
        s.attempted++;
        s.keptList.push({ ...base, sha: o.sha ?? "" });
      } else if (o.kind === "reverted") {
        s.attempted++;
        const reason = o.reason ?? "unknown";
        s.reverted[reason] = (s.reverted[reason] ?? 0) + 1;
        s.revertedList.push({ ...base, reason, detail: scrub(String(o.detail ?? "")).slice(0, 300) });
      } else s.skipped++;
    }
    return s;
  });
  const sum = (f: (r: RepoSummary) => number) => repos.reduce((a, r) => a + f(r), 0);
  const timeline: { at: string; what: string }[] = [];
  for (const e of events) {
    if (e.type === "shift.start") timeline.push({ at: e.ts, what: "shift started" });
    if (e.type === "shift.resumed") timeline.push({ at: e.ts, what: `process restarted, resumed with ${e.inFlight} (${e.done} issues already done, not redone)` });
    if (e.type === "repo.finished") {
      const tail =
        Number(e.kept) === 0
          ? "nothing to push"
          : e.pushed === false
            ? "push failed"
            : e.scanOk === false
              ? "branch pushed, SonarQube analysis failed"
              : "branch pushed and analysed by SonarQube Cloud";
      timeline.push({ at: e.ts, what: `${e.repo} finished: ${e.kept} kept, ${tail}` });
    }
    if (e.type === "repo.pr_opened") timeline.push({ at: e.ts, what: `${e.repo}: pull request #${e.pr} opened for SonarQube to analyse` });
    if (e.type === "repo.after_late") timeline.push({ at: e.ts, what: `${e.repo}: SonarQube finished analysing pull request #${e.pr}, quality gate ${e.gate}` });
    if (e.type === "repo.excluded") timeline.push({ at: e.ts, what: `${e.repo} not worked on: ${e.reason}` });
    if (e.type === "repo.plan_failed") timeline.push({ at: e.ts, what: `${e.repo} could not be planned: ${scrub(String(e.error)).slice(0, 120)}` });
    if (e.type === "shift.end") timeline.push({ at: e.ts, what: "shift ended" });
    if (e.type === "shift.patrol" && Number(e.jobs) > 0) {
      const rs = Object.values((e.repos ?? {}) as Record<string, PatrolRepo>);
      const fresh = rs.reduce((a, r) => a + (r.fresh ?? 0), 0);
      const retries = rs.reduce((a, r) => a + (r.retries ?? 0), 0);
      timeline.push({ at: e.ts, what: `patrol round ${e.round}: SonarQube rescanned, ${plural(fresh, "new issue")} queued, ${retries} reverted issue${retries === 1 ? "" : "s"} retried` });
    }
  }
  for (const line of supervisor) {
    const m = /^(\S+Z) (chaos-kill: kill -9.*|shift process died.*)$/.exec(line.trim());
    if (m) timeline.push({ at: new Date(m[1]).toISOString(), what: m[2].startsWith("chaos") ? "pull-the-plug: shift process killed with kill -9" : m[2] });
  }
  timeline.sort((a, b) => a.at.localeCompare(b.at));
  const firstAt = events[0]?.ts;
  const lastAt = events.at(-1)?.ts;
  const tirion = events.filter((e) => e.type === "issue.tirion");
  return {
    shiftId: meta.shiftId,
    repos,
    totals: {
      repos: repos.length,
      planned: sum((r) => r.planned),
      attempted: sum((r) => r.attempted),
      kept: sum((r) => r.kept),
      reverted: sum((r) => Object.values(r.reverted).reduce((a, b) => a + b, 0)),
      skipped: sum((r) => r.skipped)
    },
    firstAt,
    lastAt,
    wallClock: firstAt && lastAt ? duration(Date.parse(lastAt) - Date.parse(firstAt)) : "0 min",
    timeline,
    costUsd: tirion.reduce((a, e) => a + costOf(e.usage), 0),
    tirionRuns: tirion.length,
    patrol: {
      rounds: patrols.length,
      found: sum((r) => patrolRepo(r.repo, "fresh")),
      retries: sum((r) => patrolRepo(r.repo, "retries")),
      refereeOpen: new Set(events.filter((e) => e.type === "issue.referee_open").map((e) => `${e.repo}/${e.issue}`)).size
    }
  };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
export function headline(s: Summary): string {
  const first = `While you were away, Graveyard Shift fixed ${s.totals.kept} of ${s.totals.planned} SonarQube issues across ${plural(s.totals.repos, "repo")}.`;
  return s.totals.kept > 0 ? `${first} Every kept change passed the repo's own checks.` : first;
}

export function needsYou(s: Summary): string[] {
  const lines: string[] = [];
  for (const r of s.repos) {
    if (r.pr && r.after?.gate.status === "ERROR") {
      lines.push(`Fix first: ${r.repo} PR #${r.pr.number} did not pass the SonarQube quality gate.`);
    }
  }
  for (const r of s.repos) {
    if (r.pr && r.after?.gate.status !== "OK" && r.after?.gate.status !== "ERROR") {
      lines.push(`Wait: ${r.repo} PR #${r.pr.number} has no SonarQube result yet.`);
    }
  }
  const okRepos = s.repos.filter((r) => r.pr && r.after?.gate.status === "OK");
  if (okRepos.length > 0) {
    const details = okRepos.map((r) => `${r.repo} #${r.pr!.number}`).join(", ");
    lines.push(`Ready to review: ${okRepos.length} pull request${okRepos.length === 1 ? "" : "s"} passed the quality gate (${details}).`);
  }
  if (s.totals.skipped > 0) {
    lines.push(`Left for a human: ${s.totals.skipped} issue${s.totals.skipped === 1 ? "" : "s"} the triager did not think were safe one-file fixes.`);
  }
  return lines;
}

export function crewNotes(s: Summary): string[] {
  const lines: string[] = [];
  if (s.totals.skipped > 0) {
    lines.push(`Triager: I said no to ${plural(s.totals.skipped, "issue")}. Sorry, those are yours.`);
  }
  if (s.tirionRuns > 0) {
    const cost = s.costUsd > 0 ? `, reported cost $${s.costUsd.toFixed(2)}` : "";
    lines.push(`Tirion: ${plural(s.tirionRuns, "run")}${cost}. No coffee breaks.`);
  }
  const verifierRejected = s.repos.reduce((a, r) => a + (r.reverted["verifier_rejected"] ?? 0), 0);
  if (verifierRejected > 0) {
    lines.push(`Verifier: ${plural(verifierRejected, "edit")} passed every test and I still threw ${verifierRejected === 1 ? "it" : "them"} out. Green is not the same as right.`);
  }
  const plugCount = s.timeline.filter((t) => t.what.startsWith("pull-the-plug")).length;
  if (plugCount > 0) {
    lines.push(`The plug: pulled ${plural(plugCount, "time")}. We noticed. We carried on.`);
  }
  return lines;
}
const smells = (c?: { counts: { code_smells: number; bugs: number; vulnerabilities: number } }) =>
  c ? `${c.counts.bugs} / ${c.counts.vulnerabilities} / ${c.counts.code_smells}` : "n/a";
// "after" is the SonarQube analysis of the shift's pull request: issues the fixes introduced, and the PR's quality gate.
const prAfter = (r: RepoSummary) => (r.pr || r.after?.scanOk ? r.after : undefined);
const gateLine = (r: RepoSummary) => `${r.before.gate.status} → ${prAfter(r)?.gate.status ?? "n/a"}`;
const linkText = (r: RepoSummary) => (r.pr ? `PR #${r.pr.number}` : "branch");
const linkUrl = (r: RepoSummary) => r.pr?.url ?? r.compareUrl;
const reasons = (r: RepoSummary) => Object.entries(r.reverted).map(([k, v]) => `${k} ${v}`).join(", ") || "none";

export function renderMarkdown(s: Summary): string {
  const out: string[] = [];
  out.push(`# Morning Report: shift ${s.shiftId}`, "", `**${headline(s)}**`, "");
  out.push(`- Wall clock: ${s.wallClock} (${s.firstAt ? utc(s.firstAt) : "?"} to ${s.lastAt ? utc(s.lastAt) : "?"})`);
  out.push(`- Issues: ${s.totals.planned} planned, ${s.totals.attempted} attempted by Tirion, ${s.totals.kept} kept, ${s.totals.reverted} reverted, ${s.totals.skipped} skipped by the triager`);
  out.push(`- Tirion runs: ${s.tirionRuns}${s.costUsd > 0 ? `, reported cost $${s.costUsd.toFixed(2)}` : ""}`);
  if (s.patrol.rounds > 0)
    out.push(
      `- Patrol: ${plural(s.patrol.rounds, "SonarQube rescan")} after the queue drained, ${plural(s.patrol.found, "new issue")} found, ${s.patrol.retries} reverted issue${s.patrol.retries === 1 ? "" : "s"} retried with the failure reason`
    );
  if (s.patrol.refereeOpen > 0) out.push(`- Referee: SonarQube still reports ${plural(s.patrol.refereeOpen, "kept fix")} as open on the shift branch`);
  const needs = needsYou(s);
  if (needs.length > 0) {
    out.push("", "## Needs you", "");
    for (const line of needs) out.push(`- ${line}`);
    out.push("");
  }
  const notes = crewNotes(s);
  if (notes.length > 0) {
    out.push("## Notes from the crew", "");
    for (const line of notes) out.push(`- ${line}`);
    out.push("");
  }
  out.push("## Repos", "", "| Repo | Kept | Reverted | Skipped | Bugs / Vulns / Smells on main | New in the PR | Quality gate (main → PR) | Link |", "| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const r of s.repos) {
    out.push(`| ${r.repo} | ${r.kept} of ${r.planned} | ${reasons(r)} | ${r.skipped} | ${smells(r.before)} | ${smells(prAfter(r))} | ${gateLine(r)} | [${linkText(r)}](${linkUrl(r)}) |`);
  }
  out.push("", "Gate checks per repo: " + s.repos.map((r) => `${r.repo} (${r.gate.join(", ") || "none"}${r.excluded.length ? `; already failing on main, not used: ${r.excluded.join(", ")}` : ""})`).join("; "), "");
  out.push("## Timeline (UTC)", "");
  for (const t of s.timeline) out.push(`- ${utc(t.at)}: ${t.what}`);
  out.push("", "## Kept changes", "");
  for (const r of s.repos) for (const k of r.keptList) out.push(`- ${r.repo} \`${k.sha}\`: ${k.rule} in \`${k.file}\` (${k.issue})`);
  out.push("", "## Reverted changes and why", "");
  for (const r of s.repos) for (const k of r.revertedList) out.push(`- ${r.repo}: ${k.rule} in \`${k.file}\`: **${k.reason}**${k.detail ? `: ${k.detail.replace(/\n/g, " ")}` : ""}`);
  out.push("", "Every number above comes from the shift's run log and from SonarQube Cloud analyses of main and of each repo's shift pull request.", "");
  return out.join("\n");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function renderHtml(s: Summary): string {
  const rows = s.repos
    .map(
      (r) => `<tr><td>${esc(r.repo)}</td><td class="num">${r.kept}<span class="of"> / ${r.planned}</span></td><td>${esc(reasons(r))}</td><td class="num">${r.skipped}</td><td class="num">${smells(r.before)}</td><td class="num">${smells(prAfter(r))}</td><td><span class="gate ${esc(r.before.gate.status)}">${esc(r.before.gate.status)}</span> → <span class="gate ${esc(prAfter(r)?.gate.status ?? "na")}">${esc(prAfter(r)?.gate.status ?? "n/a")}</span></td><td><a href="${esc(linkUrl(r))}">${esc(linkText(r))}</a></td></tr>`
    )
    .join("\n");
  const timeline = s.timeline.map((t) => `<li><time>${esc(utc(t.at))}</time> ${esc(t.what)}</li>`).join("\n");
  const reverted = s.repos
    .flatMap((r) => r.revertedList.map((k) => `<li><b>${esc(k.reason)}</b> ${esc(r.repo)}: ${esc(k.rule)} in <code>${esc(k.file)}</code>${k.detail ? ` <span class="detail">${esc(k.detail)}</span>` : ""}</li>`))
    .join("\n");
  const kept = s.repos.flatMap((r) => r.keptList.map((k) => `<li><code>${esc(k.sha)}</code> ${esc(r.repo)}: ${esc(k.rule)} in <code>${esc(k.file)}</code></li>`)).join("\n");
  const needsList = needsYou(s);
  const notesList = crewNotes(s);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Morning Report: Graveyard Shift ${esc(s.shiftId)}</title><link rel="stylesheet" href="style.css"></head>
<body><main>
<p class="eyebrow">Graveyard Shift · Morning Report · shift ${esc(s.shiftId)}</p>
<h1>${esc(headline(s))}</h1>
<section class="stats">
<div><b>${s.totals.kept}</b><span>kept</span></div><div><b>${s.totals.reverted}</b><span>reverted</span></div><div><b>${s.totals.skipped}</b><span>skipped</span></div><div><b>${esc(s.wallClock)}</b><span>unattended</span></div><div><b>${s.timeline.filter((t) => t.what.startsWith("process restarted")).length}</b><span>crash resumes</span></div>
</section>
${needsList.length > 0 ? `<h2>Needs you</h2><ul>${needsList.map((l) => `<li>${esc(l)}</li>`).join("\n")}</ul>` : ""}
${notesList.length > 0 ? `<h2>Notes from the crew</h2><ul>${notesList.map((l) => `<li>${esc(l)}</li>`).join("\n")}</ul>` : ""}
<h2>Repos</h2>
<table><thead><tr><th>Repo</th><th>Kept</th><th>Reverted</th><th>Skipped</th><th>Bugs / Vulns / Smells on main</th><th>New in the PR</th><th>Quality gate (main → PR)</th><th></th></tr></thead><tbody>
${rows}
</tbody></table>
<h2>Timeline (UTC)</h2><ol class="timeline">${timeline}</ol>
<h2>Kept</h2><ul>${kept}</ul>
<h2>Reverted, and why</h2><ul>${reverted}</ul>
<p class="foot">Every number comes from the shift's run log and from SonarQube Cloud analyses of main and of each repo's shift pull request. Fixes by Tirion, orchestrated by Omega, refereed by SonarQube.</p>
</main></body></html>
`;
}

export function writeReport(root: string, shiftId: string): string[] {
  const stateDir = join(root, "state", shiftId);
  const meta = JSON.parse(readFileSync(join(stateDir, "meta.json"), "utf8")) as ShiftMeta;
  const events = createLog(join(stateDir, "log.jsonl"), []).read();
  const supPath = join(stateDir, "supervisor.log");
  const supervisor = existsSync(supPath) ? readFileSync(supPath, "utf8").split("\n") : [];
  const s = summarize(events, meta, supervisor);
  const runDir = join(root, "runs", shiftId);
  mkdirSync(runDir, { recursive: true });
  mkdirSync(join(root, "site"), { recursive: true });
  writeFileSync(join(runDir, "morning-report.md"), renderMarkdown(s));
  copyFileSync(join(stateDir, "log.jsonl"), join(runDir, "log.jsonl"));
  if (existsSync(supPath)) copyFileSync(supPath, join(runDir, "supervisor.log"));
  writeFileSync(join(runDir, "summary.json"), `${JSON.stringify(s, null, 2)}\n`);
  writeFileSync(join(root, "site", "index.html"), renderHtml(s));
  return [join(runDir, "morning-report.md"), join(root, "site", "index.html")];
}
