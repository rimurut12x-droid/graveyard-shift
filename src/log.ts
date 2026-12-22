import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export type ShiftEvent = { type: string; [k: string]: unknown };
export type LoggedEvent = ShiftEvent & { ts: string };
export type Log = { append(e: ShiftEvent): void; read(): LoggedEvent[]; path: string };

export function redact(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s.trim().length === 0) continue;
    out = out.split(s).join("[redacted]");
  }
  return out;
}

export function createLog(path: string, secrets: readonly string[]): Log {
  mkdirSync(dirname(path), { recursive: true });
  return {
    path,
    append(e) {
      const line = redact(JSON.stringify({ ts: new Date().toISOString(), ...e }), secrets);
      appendFileSync(path, `${line}\n`);
    },
    read() {
      if (!existsSync(path)) return [];
      const events: LoggedEvent[] = [];
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (line.trim() === "") continue;
        try {
          events.push(JSON.parse(line) as LoggedEvent);
        } catch {
          // torn line from a crash: skip it
        }
      }
      return events;
    }
  };
}
