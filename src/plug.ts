import type { LoggedEvent } from "./log.js";

export interface CheckResult {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface CheckPlugOutcome {
  pass: boolean;
  checks: CheckResult[];
}

/**
 * Pure check that a pull-the-plug restart was handled correctly.
 *
 * @param events  All log events from the shift (pre- and post-restart).
 * @param killedAt  ISO timestamp of when the process was killed.
 *
 * Checks:
 *  1. A `shift.resumed` event exists.
 *  2. Every issue that has an `issue.done` before `killedAt` has exactly one
 *     `issue.done` event total (no duplicate processing of finished issues).
 *  3. Every in-flight issue named in `shift.resumed.inFlight` has an
 *     `issue.done` after `killedAt` (the interrupted issue was finished).
 */
export function checkPlug(events: LoggedEvent[], killedAt: string): CheckPlugOutcome {
  const checks: CheckResult[] = [];

  // -- Check 1: shift.resumed exists
  const resumed = events.find((e) => e.type === "shift.resumed");
  checks.push({
    name: "shift.resumed exists",
    pass: !!resumed,
    detail: resumed ? undefined : "no shift.resumed event found in the log",
  });

  // -- Check 2: every issue finished before the kill has exactly one issue.done
  const doneBefore = events.filter(
    (e) => e.type === "issue.done" && e.ts < killedAt,
  );
  const doneBeforeKeys = new Set(doneBefore.map((e) => String(e.issue)));

  const allDone = events.filter((e) => e.type === "issue.done");
  const doneCounts = new Map<string, number>();
  for (const e of allDone) {
    const key = String(e.issue);
    doneCounts.set(key, (doneCounts.get(key) ?? 0) + 1);
  }

  const badKeys = [...doneBeforeKeys].filter(
    (key) => doneCounts.get(key) !== 1,
  );
  checks.push({
    name: "finished issues have exactly one done event",
    pass: badKeys.length === 0,
    detail:
      badKeys.length === 0
        ? undefined
        : `issues with != 1 done events: ${badKeys.join(", ")}`,
  });

  // -- Check 3: every in-flight issue has an issue.done after the restart
  const inFlight: string[] = resumed
    ? String(resumed.inFlight ?? "")
        .split(",")
        .map((k) => k.trim().replace(/#retry$/, ""))
        .filter(Boolean)
    : [];

  const missing = inFlight.filter(
    (key) =>
      !events.some(
        (e) => e.type === "issue.done" && e.ts >= killedAt && String(e.issue) === key,
      ),
  );
  checks.push({
    name: "interrupted issues have done after restart",
    pass: inFlight.length > 0 && missing.length === 0,
    detail:
      inFlight.length === 0
        ? "nothing was in flight, so the kill proved nothing: run the test again"
        : missing.length === 0
        ? undefined
        : `in-flight issues without a done after restart: ${missing.join(", ")}`,
  });

  return { pass: checks.every((c) => c.pass), checks };
}
