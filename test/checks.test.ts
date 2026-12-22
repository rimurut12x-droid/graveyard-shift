import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { baseline, detectChecks, runChecks } from "../src/checks.js";

function repo(scripts: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "gs-chk-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", scripts }));
  mkdirSync(join(dir, "node_modules"));
  return dir;
}
const ok = 'node -e "process.exit(0)"';
const bad = 'node -e "console.log(\'boom\');process.exit(1)"';

describe("checks", () => {
  it("detectChecks finds only present scripts", () => {
    expect(detectChecks(repo({ build: ok, test: ok, dev: ok }))).toEqual(["test", "build"]);
  });

  it("baseline excludes a check that already fails on main", async () => {
    const res = await baseline(repo({ test: ok, typecheck: bad }));
    expect(res.gate).toEqual(["test"]);
    expect(res.excluded.map((e) => e.name)).toEqual(["typecheck"]);
    expect(res.excluded[0].tail).toContain("boom");
  });

  it("baseline reports a failed install instead of excluding every check", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gs-chk-"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0", scripts: { test: ok }, dependencies: { nope: "git+file:///gs-does-not-exist.git" } }));
    const res = await baseline(dir);
    expect(res.installFailed).toBe(true);
    expect(res.gate).toEqual([]);
  });

  it("runChecks reports timeout as not ok", async () => {
    const dir = repo({ test: 'node -e "setTimeout(()=>{},10000)"' });
    const res = await runChecks(dir, ["test"], 500);
    expect(res.test?.ok).toBe(false);
  });

  it("runChecks passes when every named check passes", async () => {
    const res = await runChecks(repo({ test: ok, build: ok }), ["test", "build"]);
    expect(res.test?.ok && res.build?.ok).toBe(true);
  });
});
