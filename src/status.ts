import { summarize } from "./report.js";
import type { LoggedEvent } from "./log.js";
import type { ShiftMeta } from "./shift.js";

export function renderStatus(meta: ShiftMeta, events: LoggedEvent[]): string {
  const s = summarize(events, meta, []);
  const lines: string[] = [];

  const done = s.totals.attempted + s.totals.skipped;
  lines.push(
    `Shift ${s.shiftId}: ${done} of ${s.totals.planned} issues done, ${s.totals.kept} kept, ${s.totals.reverted} reverted, ${s.totals.skipped} skipped`
  );

  for (const r of s.repos) {
    const name = r.repo.padEnd(18);
    let line = `${name}${r.kept} kept / ${r.planned} planned`;
    if (r.pr) {
      line += `, PR #${r.pr.number}`;
      if (r.after?.gate?.status) {
        line += `, ${r.after.gate.status}`;
      } else {
        line += `, waiting for SonarQube`;
      }
    }
    lines.push(line);
  }

  const restarts = events.filter((e) => e.type === "shift.resumed").length;
  lines.push(`Restarts survived: ${restarts}`);

  return lines.join("\n");
}
