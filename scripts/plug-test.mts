#!/usr/bin/env npx tsx
/**
 * Pull-the-plug test for a graveyard-shift repo.
 *
 * Usage: npx tsx scripts/plug-test.mts [repo]
 *   repo  target repo to test (default: oikos)
 *
 * Requires Tirion on PATH and OPENROUTER_API_KEY (environment or .env.local).
 * Requires that the target repo has a SonarQube project on SonarQube Cloud.
 *
 * The test:
 *   1. Starts a shift with --no-push, GS_PATROL_MIN=0, --max 3, --hours 1.
 *   2. Waits until at least one issue is done and a later issue starts.
 *   3. Sends SIGKILL to the shift process group.
 *   4. Restarts the shift.
 *   5. Verifies the restart handled correctly via checkPlug().
 */

import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { checkPlug } from "../src/plug.js";
import type { LoggedEvent } from "../src/log.js";

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

const ROOT = process.cwd();

function logPath(shiftId: string): string {
  return join(ROOT, "state", shiftId, "log.jsonl");
}

function pidPath(shiftId: string): string {
  return join(ROOT, "state", shiftId, "shift.pid");
}

function readLog(shiftId: string): LoggedEvent[] {
  const p = logPath(shiftId);
  if (!existsSync(p)) return [];
  const out: LoggedEvent[] = [];
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const t = line.trim();
    if (!t) continue;
    try {
      out.push(JSON.parse(t) as LoggedEvent);
    } catch {
      // torn line – skip
    }
  }
  return out;
}

function fmt(e: LoggedEvent): string {
  const ts = e.ts.slice(11, 19); // HH:MM:SS
  const file = (e.file as string | undefined) ?? (e.repo as string | undefined) ?? "";
  return `${ts} UTC  ${(e.type as string).padEnd(20)}  ${file}`;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------ */
/*  Main                                                              */
/* ------------------------------------------------------------------ */

async function main(): Promise<number> {
  const rawRepo = process.argv[2] ?? "oikos";
  const targetsRaw = readFileSync(join(ROOT, "targets.json"), "utf8");
  const targetsData = JSON.parse(targetsRaw) as { targets: Array<{ repo: string }> };
  const target = targetsData.targets.find((t) => t.repo === rawRepo);
  if (!target) {
    const known = targetsData.targets.map((t) => t.repo).join(", ");
    console.error(`Unknown repo "${rawRepo}". Known repos: ${known}`);
    return 1;
  }
  const repo = target.repo;
  const shiftId = `plug-${Date.now()}`;
  const stateDir = join(ROOT, "state", shiftId);
  mkdirSync(stateDir, { recursive: true });

  const args = [
    "--import",
    "tsx",
    "src/cli.ts",
    "run",
    "--shift",
    shiftId,
    "--only",
    repo,
    "--max",
    "3",
    "--hours",
    "1",
    "--no-push",
  ];

  console.log(`Plug test: repo=${repo} shiftId=${shiftId}`);

  /* ---- helpers to manage a child shift process ---- */

  let child: ChildProcess | undefined;
  let exitCode: number | null = null;
  let exitPromise: Promise<number | null>;

  function startShift() {
    const proc = spawn(process.execPath, args, {
      cwd: ROOT,
      stdio: ["ignore", "ignore", "pipe"],
      detached: true,
      env: { ...process.env, GS_PATROL_MIN: "0" },
    });
    // collect stderr for diagnostics
    proc.stderr?.on("data", (b: Buffer) => process.stderr.write(b));
    child = proc;
    exitCode = null;
    exitPromise = new Promise((resolve) => {
      proc.on("exit", (code) => {
        exitCode = code;
        resolve(code);
      });
    });
  }

  /* ---- run ---- */

  let lastEventCount = 0;
  let killed = false;
  let killedAt = "";
  let secondRun = false;

  startShift();

  // poll loop
  while (true) {
    // read new events and print them
    const events = readLog(shiftId);
    for (let i = lastEventCount; i < events.length; i++) {
      console.log(fmt(events[i]));
    }
    lastEventCount = events.length;

    // check if the current child has exited
    const exited = await Promise.race([
      exitPromise,
      sleep(400),
    ]);

    if (exited !== undefined) {
      // process exited – read any final events
      const finalEvents = readLog(shiftId);
      for (let i = lastEventCount; i < finalEvents.length; i++) {
        console.log(fmt(finalEvents[i]));
      }
      lastEventCount = finalEvents.length;

      if (!secondRun) {
        console.error("ERROR: first shift exited before we could kill it");
        return 1;
      }
      // second run is done
      break;
    }

    // decide when to kill
    if (!killed && events.length > 0) {
      // find the last issue.done, then check for a later issue.start
      const doneIndices = events
        .map((e, i) => (e.type === "issue.done" ? i : -1))
        .filter((i) => i >= 0);
      if (doneIndices.length > 0) {
        const lastDoneIdx = doneIndices[doneIndices.length - 1];
        const laterStart = events
          .slice(lastDoneIdx + 1)
          .some((e) => e.type === "issue.start");
        if (laterStart) {
          // time to kill
          const pidPathStr = pidPath(shiftId);
          if (!existsSync(pidPathStr)) {
            console.error("ERROR: shift.pid not found, can't kill");
            return 1;
          }
          const pid = Number(readFileSync(pidPathStr, "utf8").trim());
          if (!Number.isInteger(pid) || pid <= 1) {
            console.error(`ERROR: invalid pid ${pid}`);
            return 1;
          }

          killedAt = new Date().toISOString();
          console.log(`--- kill -9 ${pid} ---`);

          // kill the process group (child was detached)
          try {
            process.kill(-pid, "SIGKILL");
          } catch {
            // may already be dead
          }

          killed = true;

          // wait for the old process to die
          await exitPromise;

          // start the second run
          console.log("--- restarting ---");
          secondRun = true;
          startShift();
        }
      }
    }
  }

  /* ---- checks ---- */

  const allEvents = readLog(shiftId);
  const result = checkPlug(allEvents, killedAt);

  let failed = 0;
  for (const c of result.checks) {
    const tag = c.pass ? "PASS" : "FAIL";
    if (!c.pass) failed++;
    const detail = c.detail ? `  # ${c.detail}` : "";
    console.log(`${tag}  ${c.name}${detail}`);
  }

  return failed > 0 ? 1 : 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
