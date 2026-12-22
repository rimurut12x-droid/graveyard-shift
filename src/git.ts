import { execFile } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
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

export async function prepareClone(opts: { url: string; dir: string; deployKey?: string; branch: string }): Promise<void> {
  const env = opts.deployKey ? { GIT_SSH_COMMAND: sshCommand(opts.deployKey) } : {};
  if (!existsSync(join(opts.dir, ".git"))) {
    mkdirSync(dirname(opts.dir), { recursive: true });
    await git(dirname(opts.dir), ["clone", "-q", opts.url, opts.dir], env);
  }
  if (opts.deployKey) await git(opts.dir, ["config", "core.sshCommand", sshCommand(opts.deployKey)]);
  const current = await git(opts.dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (current === opts.branch) return;
  const exists = await git(opts.dir, ["branch", "--list", opts.branch]);
  await git(opts.dir, exists ? ["checkout", "-q", opts.branch] : ["checkout", "-q", "-b", opts.branch]);
}

export async function resetClean(dir: string): Promise<void> {
  await git(dir, ["reset", "-q", "--hard", "HEAD"]);
  await git(dir, ["clean", "-qfd", "-e", "node_modules"]);
}

export async function changedFiles(dir: string): Promise<string[]> {
  await git(dir, ["add", "-A", "-N"]);
  const out = await git(dir, ["diff", "--name-only", "HEAD"]);
  return out === "" ? [] : out.split("\n");
}

export async function diffText(dir: string): Promise<string> {
  await git(dir, ["add", "-A", "-N"]);
  return git(dir, ["diff", "HEAD"]);
}

export async function commitAll(dir: string, message: string): Promise<string> {
  const now = new Date().toISOString();
  await git(dir, ["add", "-A"]);
  await git(
    dir,
    ["-c", `user.name=${IDENTITY.name}`, "-c", `user.email=${IDENTITY.email}`, "commit", "-q", "-m", message],
    { GIT_AUTHOR_DATE: now, GIT_COMMITTER_DATE: now, TZ: "UTC" }
  );
  return git(dir, ["rev-parse", "--short", "HEAD"]);
}

export async function pushBranch(dir: string, branch: string): Promise<void> {
  await git(dir, ["push", "-q", "-u", "origin", branch]);
}
