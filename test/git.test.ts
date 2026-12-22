import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { changedFiles, commitAll, currentBranch, diffText, findCommit, head, prepareClone, pushBranch, resetClean, restore } from "../src/git.js";

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function origin() {
  const root = mkdtempSync(join(tmpdir(), "gs-git-"));
  const seed = join(root, "seed");
  execFileSync("git", ["init", "-q", "-b", "main", seed]);
  writeFileSync(join(seed, "a.ts"), "export const a = 1;\n");
  sh(seed, "add", ".");
  sh(seed, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  const bare = join(root, "origin.git");
  execFileSync("git", ["clone", "-q", "--bare", seed, bare]);
  return { root, url: bare };
}

describe("git", () => {
  it("prepareClone starts the shift branch fresh from origin main, dropping stale local work", async () => {
    const { root, url } = origin();
    const dir = join(root, "work", "repo");
    await prepareClone({ url, dir, branch: "graveyard-shift/2026-12-22" });
    writeFileSync(join(dir, "a.ts"), "export const a = 2;\n");
    await commitAll(dir, "old dry-run change");
    writeFileSync(join(dir, "junk.ts"), "dirty");
    await prepareClone({ url, dir, branch: "graveyard-shift/2026-12-22" });
    expect(sh(dir, "rev-parse", "--abbrev-ref", "HEAD")).toBe("graveyard-shift/2026-12-22");
    expect(sh(dir, "rev-parse", "HEAD")).toBe(sh(url, "rev-parse", "main"));
    expect(existsSync(join(dir, "junk.ts"))).toBe(false);
  });

  it("restore puts back branch and sha after Tirion committed and switched branch", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "gs" });
    const base = await head(dir);
    writeFileSync(join(dir, "a.ts"), "export const a = 9;\n");
    sh(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "tirion did this");
    sh(dir, "checkout", "-q", "-b", "elsewhere");
    await restore(dir, "gs", base);
    expect(await currentBranch(dir)).toBe("gs");
    expect(await head(dir)).toBe(base);
  });

  it("changedFiles against a base sha sees committed changes too", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "gs" });
    const base = await head(dir);
    writeFileSync(join(dir, "a.ts"), "export const a = 9;\n");
    sh(dir, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "sneaky");
    expect(await changedFiles(dir, base)).toEqual(["a.ts"]);
    expect(await diffText(dir, base)).toContain("a = 9");
  });

  it("restore removes a stale index.lock left by a power loss", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "gs" });
    writeFileSync(join(dir, ".git", "index.lock"), "");
    writeFileSync(join(dir, "a.ts"), "broken");
    await restore(dir, "gs", await head(dir));
    expect(readFileSync(join(dir, "a.ts"), "utf8")).toBe("export const a = 1;\n");
  });

  it("findCommit finds a commit made for an issue key", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "gs" });
    expect(await findCommit(dir, "AYx-1")).toBe("");
    writeFileSync(join(dir, "a.ts"), "export const a = 7;\n");
    const sha = await commitAll(dir, "fix(sonar): r in a.ts\n\nSonarQube issue AYx-1: m");
    expect(await findCommit(dir, "AYx-1")).toBe(sha);
    expect(await findCommit(dir, "AYx-10")).toBe("");
  });

  it("resetClean restores a half-written file and removes new files", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "b" });
    writeFileSync(join(dir, "a.ts"), "export const a = ");
    writeFileSync(join(dir, "new.ts"), "x");
    await resetClean(dir);
    expect(readFileSync(join(dir, "a.ts"), "utf8")).toBe("export const a = 1;\n");
    expect(existsSync(join(dir, "new.ts"))).toBe(false);
  });

  it("commitAll uses UTC dates and the noreply identity", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "b" });
    writeFileSync(join(dir, "a.ts"), "export const a = 3;\n");
    await commitAll(dir, "msg");
    const [name, email, date] = sh(dir, "log", "-1", "--format=%an%n%ae%n%cI").split("\n");
    expect(name).toBe("rimurut12x-droid");
    expect(email).toBe("rimurut12x-droid@users.noreply.github.com");
    expect(date).toMatch(/(Z|\+00:00)$/);
  });

  it("changedFiles lists new and modified files", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "b" });
    writeFileSync(join(dir, "a.ts"), "export const a = 4;\n");
    writeFileSync(join(dir, "b.ts"), "export const b = 1;\n");
    expect((await changedFiles(dir)).sort()).toEqual(["a.ts", "b.ts"]);
  });

  it("pushBranch puts the branch on origin", async () => {
    const { root, url } = origin();
    const dir = join(root, "w");
    await prepareClone({ url, dir, branch: "graveyard-shift/x" });
    writeFileSync(join(dir, "a.ts"), "export const a = 5;\n");
    const sha = await commitAll(dir, "m");
    await pushBranch(dir, "graveyard-shift/x");
    expect(sh(url, "rev-parse", "--short", "graveyard-shift/x")).toBe(sha);
  });
});
