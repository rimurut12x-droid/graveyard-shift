import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runProc, tail } from "./proc.js";

export type CheckName = "test" | "typecheck" | "build" | "lint";
export type CheckResult = { ok: boolean; ms: number; tail: string };
export const CHECK_ORDER: readonly CheckName[] = ["test", "typecheck", "build", "lint"];

export function detectChecks(dir: string): CheckName[] {
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { scripts?: Record<string, string> };
  const scripts = pkg.scripts ?? {};
  return CHECK_ORDER.filter((name) => typeof scripts[name] === "string" && scripts[name].trim() !== "");
}

export async function runChecks(
  dir: string,
  names: readonly CheckName[],
  timeoutMs = 600_000
): Promise<Partial<Record<CheckName, CheckResult>>> {
  const out: Partial<Record<CheckName, CheckResult>> = {};
  for (const name of names) {
    const r = await runProc("npm", ["run", name, "--silent"], { cwd: dir, timeoutMs, env: { ...process.env, CI: "1" } });
    out[name] = { ok: r.code === 0 && !r.timedOut, ms: r.ms, tail: tail(`${r.stdout}\n${r.stderr}`) };
  }
  return out;
}

export const allPassed = (res: Partial<Record<CheckName, CheckResult>>) => Object.values(res).every((r) => r?.ok);

export type Baseline = { gate: CheckName[]; excluded: { name: CheckName; tail: string }[]; installFailed: boolean; installTail?: string };

export async function baseline(dir: string): Promise<Baseline> {
  if (!existsSync(join(dir, "node_modules"))) {
    const lock = existsSync(join(dir, "package-lock.json"));
    const r = await runProc("npm", [lock ? "ci" : "install", "--no-audit", "--no-fund"], { cwd: dir, timeoutMs: 900_000 });
    if (r.code !== 0 || r.timedOut) return { gate: [], excluded: [], installFailed: true, installTail: tail(`${r.stdout}\n${r.stderr}`) };
  }
  const names = detectChecks(dir);
  const res = await runChecks(dir, names);
  const gate: CheckName[] = [];
  const excluded: { name: CheckName; tail: string }[] = [];
  for (const name of names) {
    const r = res[name];
    if (r?.ok) gate.push(name);
    else excluded.push({ name, tail: r?.tail ?? "" });
  }
  return { gate, excluded, installFailed: false };
}
