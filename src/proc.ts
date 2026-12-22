import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

let registry: string | undefined;
/** Directory where every running child's process-group id is recorded, so a restarted shift can kill orphans. */
export function setChildRegistry(dir: string | undefined): void {
  registry = dir;
  if (dir) mkdirSync(dir, { recursive: true });
}

/** Kill every process group recorded in `dir` (left by a shift that died) and clear the records. */
export function reapChildren(dir: string): number {
  let n = 0;
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    const pid = Number(name);
    if (Number.isInteger(pid) && pid > 1) {
      try {
        process.kill(-pid, "SIGKILL");
        n++;
      } catch {
        // already gone
      }
    }
    rmSync(join(dir, name), { force: true });
  }
  return n;
}

export type ProcResult = { code: number | null; signal: NodeJS.Signals | null; stdout: string; stderr: string; ms: number; timedOut: boolean };

/** Run a command in its own process group so a timeout kills the whole tree. */
export function runProc(
  cmd: string,
  args: string[],
  opts: { cwd: string; env?: NodeJS.ProcessEnv; timeoutMs: number; keep?: number }
): Promise<ProcResult> {
  const keep = opts.keep ?? 64_000;
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true
    });
    const record = registry && child.pid ? join(registry, String(child.pid)) : undefined;
    if (record) writeFileSync(record, "");
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (b: Buffer) => (stdout = (stdout + b.toString()).slice(-keep)));
    child.stderr.on("data", (b: Buffer) => (stderr = (stderr + b.toString()).slice(-keep)));
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        if (child.pid) process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, opts.timeoutMs);
    child.on("error", (err) => {
      clearTimeout(timer);
      if (record) rmSync(record, { force: true });
      resolve({ code: 127, signal: null, stdout, stderr: stderr + String(err), ms: Date.now() - started, timedOut });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (record) rmSync(record, { force: true });
      resolve({ code, signal, stdout, stderr, ms: Date.now() - started, timedOut });
    });
  });
}

export const tail = (text: string, lines = 40) => text.split("\n").slice(-lines).join("\n");
