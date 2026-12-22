# Graveyard Shift — design

Entry for the WeMakeDevs **Night Shift** hackathon (Sonar Tirion + Future AGI Omega + SonarQube Cloud).
Submissions close 2026-12-23 18:29 UTC. Design written 2026-12-22 06:30 UTC.

## Intent

"You sleep. Your tech debt doesn't."

We have shipped ~30 hackathon repos in a month. None of them was ever cleaned up: SonarQube would find
hundreds of code smells, bugs and security hotspots across them. Graveyard Shift is a crew of Omega agents
that works through those SonarQube issues overnight, one at a time, using Tirion as the hands and
SonarQube as the referee, and leaves a branch per repo plus a Morning Report with hard numbers.

Why this shape (from what won past events we entered, see `/Users/rico/BOT TRADE/WINNING-IDEAS.md`):
- A real problem of the builder's own, left running for real (SetAside pattern): it runs on our own repos.
- Hard numbers from a real run (Elsewhere pattern): issues fixed, tests still green, gate before/after.
- The sponsors' features are the core (Airlock pattern): Omega is the orchestrator and the crash
  recovery; Tirion does every code change; SonarQube decides what counts as fixed.

## Hackathon rules this must satisfy (from wemakedevs.org/hackathons/nightshift)

- Uses both Tirion and Omega (projects using one cannot win).
- Agents run unattended for at least 6 consecutive hours during the window; run log with timestamps.
- Pull-the-plug test: kill the process mid-task, restart, it resumes from the last checkpoint. Shown in demo.
- Own projects / forks / sample code only.
- Public GitHub repo with README explaining the agents and how to run them.
- SonarQube Cloud project for this repo with the quality gate **passing on main**.
- Demo video ≤ 3 minutes: Tirion building the project, agents operating, pull-the-plug test.
- Judging: 25 Tirion/SonarQube use, 25 Omega quality, 20 synergy (Omega agents using Tirion and
  SonarQube — also the tie-breaker), 20 real-world trustworthiness, 10 demo. Bonus AirPods for
  "Best Morning Report".

## Goals

1. An Omega-based crew that, for each target repo, takes open SonarQube issues and for each issue:
   asks Tirion (headless) to fix exactly that issue, verifies the change, and keeps it or reverts it.
2. Crash safety that is real, not staged: every issue is a durable unit of work. `kill -9` at any
   moment, restart the same command, and the shift continues; finished issues are never redone and the
   in-flight issue is safely retried from a clean tree.
3. A trustworthy result: a change is kept only if the repo's own checks (tests/typecheck/build, whatever
   the repo has) still pass and the issue's rule no longer fires on that spot. Anything else is reverted
   and recorded as "skipped" with the reason. Never a green-but-wrong change.
4. A Morning Report (Markdown, plus a static HTML page) with: per repo issues found / attempted /
   fixed / reverted (with reasons), tests green yes/no, quality gate before vs after, cost (tokens/$),
   wall-clock, crash/resume events, and a link to the pushed branch compare view.
5. A run log: JSONL, one line per event, UTC ISO timestamps, committed to this repo after the real run.
6. A real ≥ 6 h unattended run on 4–6 of our own public repos before the deadline.

## Non-goals

- No web app or dashboard server. The report is a generated file.
- No PR creation through the GitHub API (no token available); we push a branch and link the
  compare URL — a human opens the PR in one click.
- No fixing of issues that need design decisions (e.g. "cognitive complexity too high" refactors
  across files are allowed to be attempted but are expected to be reverted often; that is fine).
- Not a general product; it only has to be honest and work on our repos.

## Anti-goals (failure even if it "works")

- A kept change that breaks a test or the build, or silently changes behavior.
- Fabricated numbers in the report or the video. Every number comes from the run log.
- A pull-the-plug demo that is faked (e.g. a scripted "resume" message without a real kill).
- Leaking secrets: keys only in `.env.local` (gitignored); never in logs, report, commits or video.
- Anything revealing the builder's location or local timezone in public artifacts (all times UTC,
  English only).

## Constraints

- Node 22+ / TypeScript. Omega packages from npm: `@future-agi/omega-core` 1.9.0 (docs sometimes say
  `@omega/core`; the npm name is `@future-agi/omega-core`). Local Omega source for reading is at
  `/Users/rico/BOT TRADE/nightshift/omega-src` (not part of this repo).
- Model provider: OpenRouter for both Omega and Tirion, cheap model (default
  `openrouter:deepseek/deepseek-v4-flash`, configurable). The user puts `OPENROUTER_API_KEY` and
  `SONAR_TOKEN` in `.env.local` themself.
- Tirion is installed and configured by the user (headless use: `tirion -p "..." --cd <dir>
  --format result-json --prompt-permission-mode fail-on-ask --timeout <s>`; exit codes 0 ok, 1 fail,
  75 provider lost → retry, 143 timeout).
- SonarQube Cloud free plan, public projects, organization bound to GitHub user `rimurut12x-droid`.
  The user signs up and imports projects themself.
- Git pushes use existing repo-scoped deploy keys in `~/.ssh/<name>_deploy` via repo-local
  `core.sshCommand`. Commits are authored `rimurut12x-droid <rimurut12x-droid@users.noreply.github.com>`
  with UTC dates.
- Target repos are worked on in fresh clones under a workspace dir, never in the original folders.
- Runs on the builder's Mac; it must stay awake for 6+ hours (`caffeinate`).

## Decided how

- **Unit of work = one SonarQube issue.** Jobs are held in an Omega durable mechanism on disk so that a
  killed process resumes: the builder picks between Omega's file-backed work queue (`createWorkQueue`
  with `filePath`, leases + attempts + dead-letter) and durable runs (`DurableRunController` /
  `DurableRunWorker` with a file or SQLite store); tool side effects inside an issue go through Omega's
  runtime journal (`FileOmegaDurableTaskJournalStore`) where practical.
- **The crew (Omega agents), per issue:**
  - *Triager* — reads the issue (rule, message, file, line, severity) and the code around it; decides
    attempt / skip (skip e.g. generated files, vendored code, test fixtures) and writes a one-paragraph
    fix brief.
  - *Fixer* — calls the `tirion_fix` tool, which runs Tirion headless in the repo clone with the brief,
    limited to that file where possible, with a timeout.
  - *Verifier* — runs the repo's checks and checks the issue is gone; decides keep (commit) or revert
    (`git checkout`/`clean`) and records why.
  - *Reporter* — after the shift (or on demand) writes the Morning Report from the run log.
  The builder may use `defineCrew` for the per-issue triage→fix→verify sequence, or plain agents
  wired in code, whichever survives crashes cleanly; keep/revert decisions must be made by code, with
  the agent's judgement only on top of the hard checks.
- **"Issue is gone" check:** SonarQube is the referee. Preferred: re-analyse with SonarQube (scanner on
  the branch, read issues via Web API). If per-issue re-analysis is too slow, check locally (Tirion's
  built-in SonarQube checks or an equivalent local analysis of the touched file) per issue, and run a
  real SonarQube Cloud analysis of each repo's branch at the end of that repo's batch so the report's
  before/after numbers come from SonarQube Cloud.
- **Pull-the-plug:** a script that starts the shift, `kill -9`s it at a random moment mid-issue, starts
  it again, and the log shows `resumed` with the last finished issue. Must also work by hand (Ctrl-C /
  closing the terminal / killing the process).
- **Outputs:** `runs/<shift-id>/log.jsonl`, `runs/<shift-id>/morning-report.md`, `site/index.html`
  (the report, styled), pushed branch `graveyard-shift/<yyyy-mm-dd>` per target repo.
- **This repo itself** gets a SonarQube Cloud project with a passing gate, and was built with Tirion in
  part (the demo must show Tirion building the project — e.g. Tirion writing at least one module or the
  README/report template, recorded).

## Settled after the builder check (designer's calls)

- **Target repos must have a real test command** (checked 2026-12-22): vitest — kintsugi, theseus,
  oikos, kintsugi-demo, nogas-pay; `node --test` — token-inbox, stopgap, headcount, because, tickmark,
  tapesight, strikeline, offangle, workings, alpha-desk, yoink-gift-swap, elfworks, kestrel-rock. All
  have deploy keys. A repo without a passing test command at baseline is not a target. The keep gate is:
  baseline-passing checks (test, plus typecheck/build when present) still pass after the change.
- **Verify loop:** per issue, local checks only (repo checks + "rule no longer fires on that spot" via
  Tirion's built-in SonarQube checks or a local scan of the touched file). SonarQube Cloud analysis runs
  twice per repo: baseline (main, before the shift) and after the repo's batch (the pushed branch). The
  report's before/after counts and gate status come from those two SonarQube Cloud analyses only.
- **Issue identity:** at shift start, snapshot the open issues of each repo from the SonarQube Cloud
  Web API into the shift's job list; the job id is the SonarQube issue key and the list is frozen for
  the shift. Line numbers drift after earlier fixes, so the fixer brief carries rule, message, file and
  the code snippet, not just the line; the verifier checks by rule + file (count of that rule in that
  file went down, and nothing new appeared in the file).
- **Timeline:** the build must be ready for the real run by 2026-12-22 ~16:00 UTC; the real shift runs
  overnight (≥ 7 h wall clock). Latest possible start 2026-12-23 07:00 UTC. Report, video and submit
  after that.
- **6 h unattended + pull-the-plug:** a small supervisor (shell loop or launchd) restarts the shift
  process automatically if it dies, so a crash inside the 6 h is still unattended. The real overnight
  run includes at least one real `kill -9` (scheduled by a script at a random time) so the log shows a
  genuine resume; the demo video also shows a manual kill + resume.

## Left to the builder

- Which 4–6 target repos from the list above.
- Issue ordering and caps (per repo and per shift), timeouts, retry counts, budget cap in USD.
- Exact Omega mechanism and file layout, as long as goals 2 and 3 hold.
- Report visual design (clean, one page, numbers first).
