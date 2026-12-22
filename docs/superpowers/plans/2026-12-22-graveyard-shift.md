# Graveyard Shift Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An Omega crew that works through SonarQube issues in our own repos overnight, using Tirion for every code change and SonarQube as the referee, surviving `kill -9`, and writing a Morning Report from its run log.

**Architecture:** A Node/TypeScript CLI (`shift`). At start it snapshots each target repo's open SonarQube Cloud issues into an Omega file-backed work queue (one job per issue key). A worker leases one job at a time, resets the repo clone to a clean tree, runs an Omega crew (triager agent → `tirion_fix` tool → verifier agent) and then a code gate (repo checks + diff scope) decides keep (commit) or revert. After each repo's batch it pushes a branch and runs a SonarQube Cloud analysis of it. Every step appends a JSONL event; the report is generated from that log.

**Tech Stack:** Node 22+, TypeScript, `tsx`, `vitest`, `@future-agi/omega-core@1.9.0`, `@sonar/scan` (npx), Tirion CLI, git + SSH deploy keys, OpenRouter.

**Spec:** `docs/superpowers/specs/2026-12-22-graveyard-shift-design.md`

## Global Constraints

- Public artifacts English only; every timestamp UTC ISO-8601 (`new Date().toISOString()`); never a local timezone.
- Secrets only from `.env.local` (gitignored): `OPENROUTER_API_KEY`, `SONAR_TOKEN`. Never write a secret to the log, report, commits or stdout. Redact any env value of these keys from captured subprocess output before logging.
- Default model `openrouter:deepseek/deepseek-v4-flash`, overridable by `GS_MODEL`.
- Tirion invocation: `tirion --prompt <text> --cd <dir> --format result-json --prompt-permission-mode fail-on-ask --timeout <s>`; binary overridable by `TIRION_BIN` (tests use a fake). Exit 0 ok, 1 fail, 75 retry once, 143 timeout.
- Commits in target repos: author/committer `rimurut12x-droid <rimurut12x-droid@users.noreply.github.com>`, `GIT_AUTHOR_DATE`/`GIT_COMMITTER_DATE` = UTC now.
- Target clones live under `work/<repo>` (gitignored), never in the original folders. Push via `-c core.sshCommand="ssh -i ~/.ssh/<deployKey> -o IdentitiesOnly=yes"`.
- Branch name per target: `graveyard-shift/<yyyy-mm-dd>` (UTC date of shift start).
- A change is kept only if every check that passed at baseline still passes AND the diff touches only the issue's file (plus at most its direct test file). Otherwise revert. Agents never override this gate.
- Report numbers come only from the log and the two SonarQube Cloud analyses per repo.

## Review Focus

1. Kill during `git commit` or mid-Tirion edit → on resume the clone is dirty; worker must `reset --hard` + `clean -fd` to the repo's last kept commit before re-running the job (Task 3 + Task 8 test).
2. Tirion edits files outside the issue file (or `package.json`/lockfiles) → revert, reason `scope` (Task 6 test).
3. A baseline check that already fails (e.g. build broken on main) → that check is excluded from the gate and noted, not treated as "change broke it" (Task 4 test).
4. SonarQube API returns > 500 issues / paginates → snapshot must page through `p`/`ps` until `total` (Task 2 test).
5. Secrets in Tirion stderr/stdout (e.g. it echoes env) → redacted before logging (Task 1 test).

---

### Task 1: Scaffold, config, event log

**Files:**
- Create: `package.json`, `tsconfig.json`, `.gitignore` (`node_modules`, `.env.local`, `work/`, `state/`), `vitest.config.ts`, `src/config.ts`, `src/log.ts`, `targets.json`
- Test: `test/log.test.ts`, `test/config.test.ts`

**Interfaces:**
- Produces:
  - `type Target = { repo: string; sonarProjectKey: string; deployKey: string; maxIssues: number }`
  - `type Config = { model: string; sonarOrg: string; targets: Target[]; stateDir: string; workDir: string; secrets: string[] }`
  - `loadConfig(root: string, env?: NodeJS.ProcessEnv): Config` — reads `targets.json` and `.env.local` (simple `KEY=VALUE` parser), `secrets` = values of `OPENROUTER_API_KEY`, `SONAR_TOKEN`.
  - `type ShiftEvent = { type: string; [k: string]: unknown }`
  - `createLog(path: string, secrets: string[]): { append(e: ShiftEvent): void; read(): (ShiftEvent & { ts: string })[] }` — `append` adds `ts` (UTC ISO), redacts every secret substring to `[redacted]` in the serialized line, appends with `fs.appendFileSync` (one line, `\n`), creating parent dirs.

- [ ] **Step 1: Write failing tests**
  - `log appends one JSON line per event with a UTC ts` — ts matches `/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/`.
  - `log redacts secrets anywhere in the event` — append `{type:"x", out:"key=sk-or-123 ok"}` with secrets `["sk-or-123"]` → file has no `sk-or-123`, has `[redacted]`.
  - `read skips a torn last line` — write a partial line at end; `read()` returns only full events.
  - `loadConfig reads targets and env, default model` — expect `model === "openrouter:deepseek/deepseek-v4-flash"` when `GS_MODEL` unset.
- [ ] **Step 2:** `npx vitest run` → FAIL (modules missing).
- [ ] **Step 3:** Implement. `package.json` scripts: `test: vitest run`, `typecheck: tsc --noEmit`, `shift: tsx src/cli.ts`.
- [ ] **Step 4:** `npx vitest run` → PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5:** Commit `scaffold: config and redacting event log`.

### Task 2: SonarQube Cloud client

**Files:** Create `src/sonar.ts`. Test `test/sonar.test.ts`.

**Interfaces:**
- Produces:
  - `type SonarIssue = { key: string; rule: string; severity: string; type: string; message: string; component: string; file: string; line?: number }` (`file` = component minus `"<projectKey>:"` prefix)
  - `createSonar(opts: { token: string; fetch?: typeof fetch; base?: string }): { issues(projectKey: string, branch?: string): Promise<SonarIssue[]>; gate(projectKey: string, branch?: string): Promise<{ status: string; conditions: unknown[] }>; counts(projectKey: string, branch?: string): Promise<{ bugs: number; vulnerabilities: number; code_smells: number; security_hotspots: number }> }`
  - `runScan(opts: { dir: string; projectKey: string; org: string; branch?: string; token: string }): Promise<{ ok: boolean; output: string }>` — spawns `npx -y @sonar/scan -Dsonar.projectKey=… -Dsonar.organization=… -Dsonar.host.url=https://sonarcloud.io [-Dsonar.branch.name=…] -Dsonar.qualitygate.wait=true`, token via `SONAR_TOKEN` env (never argv).
- Endpoints (base `https://sonarcloud.io`, `Authorization: Bearer <token>`): `GET /api/issues/search?componentKeys=<k>&resolved=false&ps=500&p=<n>[&branch=]`, `GET /api/qualitygates/project_status?projectKey=<k>[&branch=]`, `GET /api/measures/component?component=<k>&metricKeys=bugs,vulnerabilities,code_smells,security_hotspots[&branch=]`.

- [ ] **Step 1: Failing tests** with an injected fake `fetch`:
  - `issues pages until total` — page 1 returns 500 issues with `total: 612`, page 2 returns 112 → result length 612, two requests with `p=1`,`p=2`.
  - `issues strips project prefix into file` — component `kintsugi:convex/tools.ts` → file `convex/tools.ts`.
  - `gate passes branch param only when given`.
  - `sends bearer token and never puts it in the URL`.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS.
- [ ] **Step 5:** Commit `sonar: issues snapshot, gate, counts, scanner`.

### Task 3: Git workspace

**Files:** Create `src/git.ts`. Test `test/git.test.ts` (uses real git on temp dirs; a bare repo stands in for GitHub).

**Interfaces:**
- Produces:
  - `prepareClone(opts: { url: string; dir: string; deployKey?: string; branch: string }): Promise<void>` — clone if missing (with sshCommand when deployKey), set repo-local `core.sshCommand`, checkout/create `branch` from default branch; idempotent on rerun (keeps existing branch and its commits).
  - `resetClean(dir: string): Promise<void>` — `git reset -q --hard HEAD && git clean -qfd` (keeps `node_modules` via `-e node_modules`).
  - `changedFiles(dir: string): Promise<string[]>` — `git add -A -N && git diff --name-only HEAD`.
  - `commitAll(dir: string, message: string): Promise<string>` — UTC dates, fixed identity, returns short sha.
  - `pushBranch(dir: string, branch: string): Promise<void>`.

- [ ] **Step 1: Failing tests:**
  - `prepareClone twice keeps commits on the shift branch`.
  - `resetClean restores a half-written file and removes new files` (simulate a crash mid-edit).
  - `commitAll uses UTC dates and the noreply identity` — `git log -1 --format=%an%n%ae%n%cI` → name, email, date ending `Z` or `+00:00`.
  - `changedFiles lists new and modified files`.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Commit `git: clone, reset, commit, push`.

### Task 4: Repo checks

**Files:** Create `src/checks.ts`. Test `test/checks.test.ts` (temp dirs with small `package.json` scripts like `"test": "node -e \"process.exit(0)\""`).

**Interfaces:**
- Produces:
  - `type CheckName = "test" | "typecheck" | "build" | "lint"`
  - `detectChecks(dir: string): CheckName[]` — scripts present in `package.json`, in that order.
  - `runChecks(dir: string, names: CheckName[], timeoutMs?: number): Promise<Record<CheckName, { ok: boolean; ms: number; tail: string }>>` — `npm run <name> --silent`, default timeout 600000, `tail` = last 40 lines.
  - `baseline(dir: string): Promise<{ gate: CheckName[]; excluded: { name: CheckName; tail: string }[] }>` — runs `npm ci` if `node_modules` missing, then all detected checks; failing ones go to `excluded`.

- [ ] **Step 1: Failing tests:** `detectChecks finds only present scripts`; `baseline excludes a check that already fails on main`; `runChecks reports timeout as not ok`.
- [ ] **Step 2–4.** **Step 5:** Commit `checks: detect, baseline, run`.

### Task 5: Tirion runner

**Files:** Create `src/tirion.ts`. Test `test/tirion.test.ts` with `test/fixtures/fake-tirion.mjs` (behavior chosen by env `FAKE_TIRION_MODE`: `edit` writes a line into the file named in the prompt and prints result-json; `fail` exit 1; `lost-once` exit 75 then success; `echo-secret` prints `$OPENROUTER_API_KEY` to stderr).

**Interfaces:**
- Produces:
  - `type TirionResult = { outcome: "ok" | "failed" | "timeout" | "lost"; finalText: string; sessionId?: string; usage?: unknown; exitCode: number; stderrTail: string; ms: number }`
  - `runTirion(opts: { dir: string; prompt: string; timeoutS: number; bin?: string; env?: NodeJS.ProcessEnv }): Promise<TirionResult>` — spawns with the Global Constraints flags, parses stdout JSON (`final_text`, `outcome`, `session_id`, `usage`), retries once on exit 75.
  - `fixPrompt(issue: SonarIssue, brief: string): string` — names rule, message, file, line, the brief, and the rules: "change only <file>", "do not change behavior", "do not edit tests, package.json or lockfiles", "stop when the issue is fixed".

- [ ] **Step 1: Failing tests:** `ok run parses final_text and session`; `exit 75 retries once then ok`; `exit 1 maps to failed`; `fixPrompt contains rule, file and the change-only-this-file rule`.
- [ ] **Step 2–4.** **Step 5:** Commit `tirion: headless runner and fix prompt`.

### Task 6: Per-issue pipeline with code gate

**Files:** Create `src/pipeline.ts`. Test `test/pipeline.test.ts` (all dependencies injected as fakes).

**Interfaces:**
- Consumes: `SonarIssue` (T2), `resetClean/changedFiles/commitAll` (T3), `runChecks/CheckName` (T4), `runTirion/fixPrompt` (T5), `createLog` (T1).
- Produces:
  - `type Outcome = { kind: "kept"; sha: string; files: string[] } | { kind: "reverted"; reason: "checks" | "scope" | "no_change" | "tirion_failed" | "verifier_rejected"; detail: string } | { kind: "skipped"; reason: string }`
  - `type Crew = { triage(issue: SonarIssue, snippet: string): Promise<{ attempt: boolean; brief: string; reason: string }>; verify(issue: SonarIssue, diff: string): Promise<{ approve: boolean; reason: string }> }`
  - `processIssue(job: { repo: string; dir: string; issue: SonarIssue; gate: CheckName[] }, deps: { crew: Crew; tirion: typeof runTirion; git: {...T3}; checks: typeof runChecks; log: Log }): Promise<Outcome>`
- Order (fixed): `resetClean` → read snippet (±15 lines around `line`, or file head) → `crew.triage` (skip if `attempt=false`) → `tirion(fixPrompt)` → `changedFiles` → scope gate (only `issue.file`, or `issue.file` plus one file matching `*.test.*`/`*.spec.*` next to it; any `package.json`, lockfile → scope) → `runChecks(gate)` → `crew.verify(diff)` → keep: `commitAll("fix(sonar): <rule> in <file>")` else `resetClean`. Log one event per stage: `issue.start`, `issue.triage`, `issue.tirion`, `issue.gate`, `issue.verify`, `issue.done` (with `outcome`).

- [ ] **Step 1: Failing tests:**
  - `keeps a change that passes checks and scope and is approved` → `kind: "kept"`, commit called once.
  - `reverts when Tirion touched another file` → `reason: "scope"`, resetClean called, no commit.
  - `reverts when a gate check fails` → `reason: "checks"`.
  - `reverts on no change` → `reason: "no_change"`.
  - `verifier cannot keep a change that failed checks` — verify returns approve but checks fail → `reverted/checks`, verify not even called.
  - `skips when triage says no` → `kind: "skipped"`, tirion not called.
- [ ] **Step 2–4.** **Step 5:** Commit `pipeline: per-issue fix with code gate`.

### Task 7: Omega crew

**Files:** Create `src/crew.ts`. Test `test/crew.test.ts`.

**Interfaces:**
- Consumes: `Crew` type (T6), `Config.model` (T1).
- Produces: `createOmegaCrew(opts: { model: string; journalDir?: string }): Crew`.
- Build with `createOmega({ providers: [createProviderFromModel(model)], agents: [agent({id:"triager",…}), agent({id:"verifier",…})] })`; `triage` and `verify` each run a one-task `defineCrew` (or `app.runJson` with an `outputSchema`) and return parsed JSON `{attempt, brief, reason}` / `{approve, reason}`. Parse failure → `triage` returns `{attempt:false, reason:"triage_unparseable"}`, `verify` returns `{approve:false, reason:"verify_unparseable"}` (safe default = no change kept). Instructions (exact intent): triager skips generated/vendored/fixture/minified files and issues needing multi-file refactors; verifier rejects diffs that change behavior beyond the issue. Imports from `@future-agi/omega-core`.

- [ ] **Step 1: Failing tests** using Omega's built-in `echo` model or a stub provider: `unparseable triage reply means do not attempt`; `unparseable verify reply means reject`; `valid JSON reply is returned as-is`.
- [ ] **Step 2–4.** **Step 5:** Commit `crew: triager and verifier on Omega`.

### Task 8: Shift runner, work queue, resume, supervisor

**Files:** Create `src/shift.ts`, `src/cli.ts`, `scripts/supervise.sh`, `scripts/chaos-kill.sh`. Test `test/shift.test.ts`, `test/fixtures/shift-child.ts`.

**Interfaces:**
- Consumes: everything above.
- Produces:
  - `openShift(stateDir: string, shiftId: string): { queue: WorkQueue; log: Log; meta: ShiftMeta }` — queue = `createWorkQueue({ filePath: <stateDir>/<shiftId>/queue.jsonl, leaseVisibilityMs: 1_800_000 })`; `meta.json` holds `shiftId`, `startedAt`, per repo baseline gate + Sonar counts/gate.
  - `planShift(cfg, deps): Promise<void>` — only if `meta.json` absent: for each target `prepareClone`, `baseline`, Sonar `counts`+`gate`+`issues` (main), enqueue up to `maxIssues` jobs `{ tenantId: repo, idempotencyKey: issue.key, kind: "issue", payload: issue }` ordered by severity (BLOCKER, CRITICAL, MAJOR, MINOR, INFO) then file; log `shift.planned`.
  - `runShift(cfg, deps, opts: { until?: number }): Promise<void>` — on start log `shift.start` or, if any job is `leased` (a previous process died), log `shift.resumed` with `{ inFlight: issueKey, done: n }`, then expire stale leases immediately (lease with the same `workerId` after restart is allowed: worker id = `"shift"`; call `queue.fail(lease, "process died", { retryInMs: 0 })` for leases found at boot, max attempts 2). Loop: lease → `processIssue` → `complete` (any Outcome counts as complete; thrown errors → `fail`). When a repo has no queued/leased jobs left: `pushBranch`, `runScan` on the branch, Sonar `counts`+`gate` (branch), log `repo.finished`. Stops at `until` (epoch ms) or when queue empty; logs `shift.end`.
  - CLI: `tsx src/cli.ts plan|run|report [--shift <id>] [--hours <n>]`; default shift id = UTC date `yyyy-mm-dd`.
  - `scripts/supervise.sh <shiftId> <hours>`: `caffeinate -dimsu` wrapping a loop that runs `npm run shift -- run --shift <id> --hours <h>` and restarts it (logging a line to `state/<id>/supervisor.log` with UTC time) if it exits non-zero, until the deadline.
  - `scripts/chaos-kill.sh <shiftId> <minMin> <maxMin>`: sleeps a random time in range, then `kill -9` the running shift process (found via a pidfile `state/<id>/shift.pid` written by `runShift`), logs the kill with UTC time to `supervisor.log`.

- [ ] **Step 1: Failing tests:**
  - `planShift is idempotent` — second call enqueues nothing (dedup by issue key).
  - `resume after SIGKILL does not redo finished jobs` — child process (`shift-child.ts`, fake crew/tirion that sleeps on job 3) is killed with SIGKILL during job 3; a second run completes jobs 3..N; log shows `shift.resumed` with `inFlight` = job 3 key; jobs 1–2 have exactly one `issue.done` each.
  - `repo is pushed and scanned once when its last job completes`.
  - `stops at until` — with `until` in the past only logs `shift.start`+`shift.end`.
- [ ] **Step 2–4.** **Step 5:** Commit `shift: durable queue, resume, supervisor, chaos kill`.

### Task 9: Morning Report

**Files:** Create `src/report.ts`, `site/style.css`. Test `test/report.test.ts` with `test/fixtures/sample-log.jsonl`.

**Interfaces:**
- Consumes: `ShiftEvent[]` (T1), `meta.json` (T8).
- Produces:
  - `summarize(events, meta): Summary` — per repo: planned, attempted, kept, reverted by reason, skipped, Sonar before/after counts and gate, compare URL `https://github.com/rimurut12x-droid/<repo>/compare/main...graveyard-shift/<date>`; totals; wall clock (first `shift.start` → last event); unattended span; crash/resume events (`shift.resumed` + supervisor kills); Tirion runs and their summed usage if present.
  - `renderMarkdown(s: Summary): string`, `renderHtml(s: Summary): string` — numbers first: headline sentence "Overnight, Graveyard Shift fixed X of Y SonarQube issues across N repos. Tests stayed green on every kept change." (the second sentence only if every kept change passed its gate, which is always true by construction, but compute it), then the per-repo table, then the crash/resume timeline, then the list of reverted issues with reasons. All times UTC.
  - CLI `report` writes `runs/<shiftId>/morning-report.md`, `runs/<shiftId>/log.jsonl` (copy), `site/index.html`.

- [ ] **Step 1: Failing tests:** `summary counts match the sample log`; `markdown headline uses computed numbers`; `report shows each resume with UTC time`; `no secret-like strings (sk-, sqp_, squ_) in output`.
- [ ] **Step 2–4.** **Step 5:** Commit `report: morning report from the run log`.

### Task 10: This repo's quality gate, README, Tirion-built piece

**Files:** Create `sonar-project.properties`, `README.md`, `LICENSE` (MIT); `scripts/scan-self.sh`.

- [ ] **Step 1:** Have Tirion (recorded on screen for the demo, by the user or via `tirion -p`) write `README.md` "How it works" section or `site/style.css`; keep that output, note it in README ("built with Tirion").
- [ ] **Step 2:** `sonar-project.properties`: `sonar.projectKey=rimurut12x-droid_graveyard-shift`, `sonar.organization=<org>`, `sonar.sources=src,scripts`, `sonar.tests=test`, `sonar.exclusions=work/**,state/**,runs/**,site/**`, `sonar.javascript.lcov.reportPaths=coverage/lcov.info`. Add vitest coverage (`@vitest/coverage-v8`, `test:coverage`).
- [ ] **Step 3:** `scripts/scan-self.sh` runs coverage then `npx -y @sonar/scan` with token from `.env.local`.
- [ ] **Step 4:** Run it after pushing to GitHub; expected: quality gate `OK` on main. Fix issues until OK.
- [ ] **Step 5:** README: hook, what each agent does, the code gate, crash safety and the pull-the-plug test, how to run (`plan`, `supervise.sh`, `chaos-kill.sh`, `report`), link to Morning Report and SonarQube project. Commit `docs: readme and sonar config`.

### Task 11: Dry run, real overnight shift, assets (ops, not TDD)

- [ ] User: SonarQube Cloud signup with GitHub, import this repo and the chosen targets, create a token into `.env.local`; Tirion installed, `tirion auth set openrouter`, `tirion vortex setup` with the token.
- [ ] Choose 4–6 targets in `targets.json` (Task-checked: tests pass at baseline). `maxIssues` sized so the shift lasts ≥ 7 h (measure average minutes per issue in the dry run).
- [ ] Dry run: 3 issues on one repo, including a manual `kill -9` mid-issue and resume. Fix anything broken.
- [ ] Real shift: `scripts/supervise.sh <date> 8` + `scripts/chaos-kill.sh <date> 60 300` in the background; Mac stays awake and on power.
- [ ] Morning: `npm run shift -- report`; commit `runs/<id>/` and `site/`; record demo (Tirion building, crew at work from the log, manual pull-the-plug), ≤ 3 min; user submits.
