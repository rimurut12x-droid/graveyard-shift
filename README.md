# Graveyard Shift

**You sleep. Your tech debt doesn't.**

Graveyard Shift is an unattended crew that works through the SonarQube Cloud issues in your repositories while nobody is watching. An Omega crew picks each issue and judges each fix. Tirion makes every code change. SonarQube Cloud is the referee. When you come back you get one pull request per repo, each with its own SonarQube quality gate, and a Morning Report that says what was kept, what was thrown away and why.

Built for the WeMakeDevs Night Shift hackathon. [Demo video](https://youtu.be/6V9ShAW0rco) · [SonarQube Cloud project](https://sonarcloud.io/project/overview?id=rimurut12x-droid_graveyard-shift)

## The real run

Shift `2026-12-23`, 05:21 to 13:20 UTC: 8 hours unattended on 14 of our own repos.

- 153 issues: 81 fixes kept, 9 reverted, 63 left for a human.
- 105 Tirion runs, $0.43 reported cost.
- One `kill -9` in the middle of an issue at 06:13:57 UTC. The shift resumed at 06:14:04, and none of the 105 finished issues was redone.
- The first pass over the queue took about 93 minutes. After that the crew patrolled: 11 rescans, 2 new issues, 15 retries. The last fix landed at about 08:26 UTC, and later rescans found nothing new to do.
- 12 of 14 pull requests passed the SonarQube quality gate. [tapesight #1](https://github.com/rimurut12x-droid/tapesight/pull/1) and [elfworks #1](https://github.com/rimurut12x-droid/elfworks/pull/1) did not. On elfworks, the open finding is one the pull request itself introduced.

Read the [Morning Report](runs/2026-12-23/morning-report.md) or the [full log](runs/2026-12-23/log.jsonl).

## How a shift works

```
targets.json ──► plan: clone each repo, run its checks on main, pull open issues from SonarQube Cloud
                   │
                   ▼
            Omega work queue (JSONL on disk, leases, retries)
                   │  one issue at a time
                   ▼
   ┌──────────────────────────────────────────────────────────────┐
   │ Omega triager   reads the issue and the code, decides         │
   │                 whether a one-file fix is safe, writes a plan │
   │ Tirion          headless run makes the edit                   │
   │ Gates           only the issue's file changed? no secrets?    │
   │                 repo tests (and typecheck/build/lint if they  │
   │                 passed on main) still pass?                   │
   │ Omega verifier  reads the diff: does it fix the issue without │
   │                 changing behavior?                            │
   │ commit or revert                                              │
   └──────────────────────────────────────────────────────────────┘
                   │
                   ▼
   repo drained ──► push graveyard-shift/<date> ──► open a pull request ──► SonarQube Cloud analyses it
                   │
                   ▼
   queue empty before the deadline ──► patrol: wait, rescan SonarQube, queue new issues
   (including ones our own fixes introduced), retry each reverted issue once with the reason
                   │
                   ▼
            Morning Report (runs/<date>/morning-report.md, site/index.html)
```

### Who does what

| Part | Role |
| --- | --- |
| **Tirion** | Every code change. Headless: `tirion --prompt … --format result-json --prompt-permission-mode fail-on-ask`. One issue, one file, no behavior change. |
| **Omega** (`@future-agi/omega-core`) | The crew: a triager agent and a verifier agent with JSON output schemas and retries (`defineCrew`), plus the durable work queue (`createWorkQueue`) that the whole shift runs on. |
| **SonarQube Cloud** | The source of work and the referee. Issues come from it; after the push it analyses the pull request, and the report shows the quality gate on main and on the pull request, plus any new issue our own fixes introduced. |

### Why you can trust a kept change

A change is kept only if all of these hold:

1. The triager judged it a safe one-file fix.
2. Tirion changed only the issue's file, no manifests, no lockfiles, no tests.
3. No secret-like string appears in the diff.
4. Every check that passed on main still passes (repos without a passing test command are not worked on at all).
5. The diff did not change between the checks and the commit.
6. The verifier approved the diff.

Anything else is reverted with `git reset --hard` to the last good commit, and the reason goes into the log and the report. Nothing is merged by the crew: the output is a pull request, SonarQube Cloud reports its quality gate on it, and a person decides. A pull request with a failing gate is listed as failing in the report, not hidden.

### Pull the plug

The shift is built to be killed. `scripts/chaos-kill.sh` sends `kill -9` to the shift process at a random time; `scripts/supervise.sh` restarts it. On restart the shift:

- kills any Tirion or npm process group the dead process left behind,
- returns the in-flight issue to the queue (finished issues are never redone),
- restores the repo to the last kept commit, and finds commits that were made just before the kill so they are not made twice.

Each restart shows in the report timeline with its UTC time.

**Try it yourself.** One command, three to seven minutes in our runs. It needs Tirion on `PATH` and an OpenRouter key. No SonarQube token, no GitHub token, and nothing is pushed:

```bash
npm install
OPENROUTER_API_KEY=... npm run plug-test
```

It starts a small shift on one public repo, waits until one issue is done and the next has started, sends `kill -9`, starts the shift again, and prints PASS or FAIL for three checks: the shift resumed, no finished issue was done twice, and the interrupted issue was finished.

## Run it

Requirements: Node 22+, git, Tirion on `PATH`, an OpenRouter key, SonarQube Cloud projects for the target repos (public projects need no token).

```bash
npm install
cp .env.local.example .env.local   # then fill in the keys
```

| Key in `.env.local` | Needed for |
| --- | --- |
| `OPENROUTER_API_KEY` | Always. The models behind Omega and Tirion. |
| `SONAR_TOKEN` | Private SonarQube projects. Public ones work without it. |
| `GITHUB_TOKEN` | Opening pull requests. Fine-grained token on the target repos: Pull requests read and write, Contents read. Without it the crew only pushes branches. |

The SonarQube and GitHub tokens are not passed to Tirion or to the target repos' npm scripts.

```bash
# check the setup: tests and types
npm test && npm run typecheck
```

List the repos in `targets.json`:

```json
{ "sonarOrg": "your-org", "targets": [{ "repo": "my-app", "sonarProjectKey": "your-org_my-app", "deployKey": "my_app_deploy", "maxIssues": 40 }] }
```

`deployKey` names a key in `~/.ssh` with write access to that repo.

```bash
# a short dry run: one repo, three issues, nothing pushed
npm run shift -- run --shift dry1 --only my-app --max 3 --hours 1 --no-push

# the real shift: 8 hours, restarted on crash, with a random kill -9 between 20 and 60 minutes in
sh scripts/supervise.sh 2026-12-23 8 &
sh scripts/chaos-kill.sh 2026-12-23 20 60 &

# the Morning Report
npm run shift -- report --shift 2026-12-23

# how far along a running shift is
npm run shift -- status --shift 2026-12-23
```

Settings: `GS_MODEL` (Omega crew model, default `openrouter:deepseek/deepseek-v4-flash`), `GS_TIRION_MODEL` (Tirion model, default `deepseek/deepseek-v4-flash`), `GS_PATROL_MIN` (minutes between patrol rescans, default 30), `GS_ANALYSIS_WAIT_MIN` (how long to wait for a SonarQube analysis, default 3), `GS_GITHUB_OWNER` (the account that owns the target repos).

## Built with Tirion

Besides every fix in the shift, Tirion wrote these parts of this repo from a prompt:

- the `status` command (`src/status.ts`),
- "Needs you" and "Notes from the crew" in the Morning Report (we edited the wording of the notes),
- the pull-the-plug test (`src/plug.ts`, `scripts/plug-test.mts`). We fixed three things in it after review: an unread output pipe, events printed twice after the restart, and a check that passed when nothing had been interrupted. SonarQube Cloud then failed our own quality gate on it (command argument injection), and Tirion wrote that fix too,
- the fix for a SonarQube finding in `scripts/smoke-tirion.mts`.

The rest was written with Claude Code.

### AI tools used besides Tirion

- Claude Code: design, the rest of the code, tests, docs and the demo video's Remotion code.
- Omega with DeepSeek V4 Flash through OpenRouter: the triager and verifier agents. Tirion ran on the same model.
- ElevenLabs: the voice in the demo video.

## Repo map

| Path | What |
| --- | --- |
| `src/shift.ts` | Planning, the queue loop, patrol rounds, crash resume, push and analysis per repo |
| `src/pipeline.ts` | One issue: triage, Tirion, gates, verify, commit or revert |
| `src/crew.ts` | The Omega triager and verifier |
| `src/tirion.ts` | Headless Tirion runner and the fix prompt |
| `src/sonar.ts` | SonarQube Cloud API client and the wait for analysis |
| `src/github.ts` | Opens or reuses the pull request for a shift branch |
| `src/plug.ts` | Checks for the pull-the-plug test |
| `src/status.ts` | Progress of a running shift |
| `src/report.ts` | Morning Report (Markdown, HTML, JSON) from the run log |
| `scripts/` | Supervisor, chaos kill, pull-the-plug test, smoke tests |
| `runs/<date>/` | Each shift's report, full timestamped log and supervisor log |

All times in logs and reports are UTC.

## License

MIT
