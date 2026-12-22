import { execFile } from "node:child_process";
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export const IDENTITY = { name: "rimurut12x-droid", email: "rimurut12x-droid@users.noreply.github.com" };

async function git(cwd: string, args: string[], env: NodeJS.ProcessEnv = {}): Promise<string> {
  const { stdout } = await run("git", args, {
    cwd,
    env: { ...process.env, ...env },
    maxBuffer: 32 * 1024 * 1024
  });
  return stdout.trim();
}

export function sshCommand(deployKey: string): string {
  return `ssh -i ${join(homedir(), ".ssh", deployKey)} -o IdentitiesOnly=yes`;
}

/** Clone if needed, then start the shift branch fresh from origin's default branch (drops stale local work). */
export async function prepareClone(opts: { url: string; dir: string; deployKey?: string; branch: string }): Promise<void> {
  const env = opts.deployKey ? { GIT_SSH_COMMAND: sshCommand(opts.deployKey) } : {};
  if (!existsSync(join(opts.dir, ".git"))) {
    mkdirSync(dirname(opts.dir), { recursive: true });
    await git(dirname(opts.dir), ["clone", "-q", opts.url, opts.dir], env);
  }
  if (opts.deployKey) await git(opts.dir, ["config", "core.sshCommand", sshCommand(opts.deployKey)]);
  rmSync(join(opts.dir, ".git", "index.lock"), { force: true });
  await git(opts.dir, ["fetch", "-q", "origin"], env);
  await git(opts.dir, ["remote", "set-head", "origin", "--auto"], env);
  const def = (await git(opts.dir, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).trim();
  await git(opts.dir, ["checkout", "-q", "-f", "-B", opts.branch, def]);
  await git(opts.dir, ["reset", "-q", "--hard", def]);
  await git(opts.dir, ["clean", "-qfd", "-e", "node_modules"]);
}

export const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]);
export const currentBranch = (dir: string) => git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);

/** Put the clone back on `branch` at `sha` with a clean tree. Single worker per clone, so a stale lock is ours. */
export async function restore(dir: string, branch: string, sha: string): Promise<void> {
  rmSync(join(dir, ".git", "index.lock"), { force: true });
  await git(dir, ["checkout", "-q", "-f", branch]);
  await git(dir, ["reset", "-q", "--hard", sha]);
  await git(dir, ["clean", "-qfd", "-e", "node_modules"]);
}

export async function resetClean(dir: string): Promise<void> {
  rmSync(join(dir, ".git", "index.lock"), { force: true });
  await git(dir, ["reset", "-q", "--hard", "HEAD"]);
  await git(dir, ["clean", "-qfd", "-e", "node_modules"]);
}

export async function changedFiles(dir: string, base = "HEAD"): Promise<string[]> {
  await git(dir, ["add", "-A", "-N"]);
  const out = await git(dir, ["diff", "--name-only", base]);
  return out === "" ? [] : out.split("\n");
}

export async function diffText(dir: string, base = "HEAD"): Promise<string> {
  await git(dir, ["add", "-A", "-N"]);
  return git(dir, ["diff", base]);
}

/** Short sha of a kept commit for this issue on the current branch, or "". */
export async function findCommit(dir: string, issueKey: string): Promise<string> {
  const out = await git(dir, ["log", "--format=%h%x09%B%x1e"]);
  for (const rec of out.split("\x1e")) {
    const [sha, body] = rec.trim().split("\t");
    if (sha && body && body.split("\n").some((l) => l.startsWith(`SonarQube issue ${issueKey}:`))) return sha;
  }
  return "";
}

export async function commitAll(dir: string, message: string): Promise<string> {
  const now = new Date().toISOString();
  await git(dir, ["add", "-A"]);
  await git(
    dir,
    ["-c", `user.name=${IDENTITY.name}`, "-c", `user.email=${IDENTITY.email}`, "commit", "-q", "--no-verify", "-m", message],
    { GIT_AUTHOR_DATE: now, GIT_COMMITTER_DATE: now, TZ: "UTC" }
  );
  return git(dir, ["rev-parse", "--short", "HEAD"]);
}

export async function pushBranch(dir: string, branch: string): Promise<void> {
  await git(dir, ["push", "-q", "-u", "origin", branch]);
}
