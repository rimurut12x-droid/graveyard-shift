import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { reapChildren, runProc, setChildRegistry } from "../src/proc.js";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe("proc", () => {
  it("records running children and reaps orphans left by a dead shift", async () => {
    const reg = mkdtempSync(join(tmpdir(), "gs-reg-"));
    setChildRegistry(reg);
    // a child that also spawns a grandchild, like npm -> vitest
    void runProc("sh", ["-c", "sleep 30 & sleep 30"], { cwd: tmpdir(), timeoutMs: 60_000 });
    await new Promise((r) => setTimeout(r, 300));
    const pids = readdirSync(reg).map(Number);
    expect(pids).toHaveLength(1);
    expect(alive(pids[0])).toBe(true);
    const n = reapChildren(reg);
    expect(n).toBe(1);
    await new Promise((r) => setTimeout(r, 200));
    expect(alive(pids[0])).toBe(false);
    expect(readdirSync(reg)).toHaveLength(0);
    setChildRegistry(undefined);
  });

  it("removes its record when the child exits normally", async () => {
    const reg = mkdtempSync(join(tmpdir(), "gs-reg-"));
    setChildRegistry(reg);
    await runProc("node", ["-e", "0"], { cwd: tmpdir(), timeoutMs: 10_000 });
    expect(readdirSync(reg)).toHaveLength(0);
    setChildRegistry(undefined);
    expect(existsSync(reg)).toBe(true);
  });
});
