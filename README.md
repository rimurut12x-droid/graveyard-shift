# Graveyard Shift

**You sleep. Your tech debt doesn't.**

Graveyard Shift is an overnight crew that works through the SonarQube Cloud issues in your repositories while nobody is watching. An Omega crew picks each issue and judges each fix. Tirion makes every code change. SonarQube Cloud is the referee. In the morning you get a branch per repo and a Morning Report that says what was kept, what was thrown away and why.

Built for the WeMakeDevs Night Shift hackathon.

## How a night works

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
   repo drained ──► push graveyard-shift/<date> ──► SonarQube Cloud analyses the branch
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
| **Omega** (`@future-agi/omega-core`) | The crew: a triager agent and a verifier agent with JSON output schemas and retries (`defineCrew`), plus the durable work queue (`createWorkQueue`) that the whole night runs on. |
| **SonarQube Cloud** | The source of work and the referee. Issues come from it; after the push it analyses the shift branch, and the report shows bugs, vulnerabilities and smells before and after, plus any kept fix it still flags. |

### Why you can trust a kept change

A change is kept only if all of these hold:

1. The triager judged it a safe one-file fix.
2. Tirion changed only the issue's file, no manifests, no lockfiles, no tests.
3. No secret-like string appears in the diff.
4. Every check that passed on main still passes (repos without a passing test command are not worked on at all).
5. The diff did not change between the checks and the commit.
6. The verifier approved the diff.

Anything else is reverted with `git reset --hard` to the last good commit, and the reason goes into the log and the report. Nothing is merged: the output is a branch you review.

### Pull the plug

The shift is built to be killed. `scripts/chaos-kill.sh` sends `kill -9` to the shift process at a random time; `scripts/supervise.sh` restarts it. On restart the shift:

- kills any Tirion or npm process group the dead process left behind,
- returns the in-flight issue to the queue (finished issues are never redone),
- restores the repo to the last kept commit, and finds commits that were made just before the kill so they are not made twice.

Each restart shows in the report timeline with its UTC time.

## Run it

Requirements: Node 22+, git, Tirion on `PATH`, an OpenRouter key, SonarQube Cloud projects for the target repos (public projects need no token).

```bash
npm install
cp .env.local.example .env.local   # put OPENROUTER_API_KEY in it
```

List the repos in `targets.json`:

```json
{ "sonarOrg": "your-org", "targets": [{ "repo": "my-app", "sonarProjectKey": "your-org_my-app", "deployKey": "my_app_deploy", "maxIssues": 40 }] }
```

`deployKey` names a key in `~/.ssh` with write access to that repo.

```bash
# a short dry run: one repo, three issues, nothing pushed
npm run shift -- run --shift dry1 --only my-app --max 3 --hours 1 --no-push

# the real night: 8 hours, restarted on crash, with a random kill -9 between 20 and 60 minutes in
sh scripts/supervise.sh 2026-12-22 8 &
sh scripts/chaos-kill.sh 2026-12-22 20 60 &

# the Morning Report
npm run shift -- report --shift 2026-12-22
```

Settings: `GS_MODEL` (Omega crew model, default `openrouter:deepseek/deepseek-v4-flash`), `GS_TIRION_MODEL` (Tirion model, default `deepseek/deepseek-v4-flash`), `GS_PATROL_MIN` (minutes between patrol rescans, default 30).

## Repo map

| Path | What |
| --- | --- |
| `src/shift.ts` | Planning, the queue loop, patrol rounds, crash resume, push and analysis per repo |
| `src/pipeline.ts` | One issue: triage, Tirion, gates, verify, commit or revert |
| `src/crew.ts` | The Omega triager and verifier |
| `src/tirion.ts` | Headless Tirion runner and the fix prompt |
| `src/sonar.ts` | SonarQube Cloud API client and the wait for branch analysis |
| `src/report.ts` | Morning Report (Markdown, HTML, JSON) from the run log |
| `scripts/` | Supervisor, chaos kill, smoke tests |
| `runs/<date>/` | Each night's report, full timestamped log and supervisor log |

All times in logs and reports are UTC.

## License

MIT
