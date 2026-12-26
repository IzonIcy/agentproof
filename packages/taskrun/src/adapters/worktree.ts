import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { git, gitOrThrow, isGitRepo, runProcess } from "../../../receipt/src/index.ts";

export async function resolveRepo(repo: string): Promise<string> {
  const expanded = repo.startsWith("~") ? join(homedir(), repo.slice(1)) : repo;
  const local = resolve(expanded);
  if (existsSync(local)) {
    if (!(await isGitRepo(local))) {
      throw new Error(`Not a git repo: ${local}`);
    }
    return local;
  }
  const match = /^([^/]+)\/([^/]+)$/.exec(repo);
  if (match === null) {
    throw new Error(`Repo not found: ${repo}`);
  }
  const owner = match[1];
  const name = match[2];
  if (owner === undefined || name === undefined) {
    throw new Error(`Repo not found: ${repo}`);
  }
  const cacheDir = join(homedir(), ".cache", "taskrun", "repos", owner, name);
  if (existsSync(cacheDir)) {
    await gitOrThrow(["fetch", "--all", "--tags"], cacheDir);
  } else {
    await mkdir(dirname(cacheDir), { recursive: true });
    await gitOrThrow(["clone", `https://github.com/${owner}/${name}.git`, cacheDir], homedir());
  }
  if (!(await isGitRepo(cacheDir))) {
    throw new Error(`Clone is not a git repo: ${cacheDir}`);
  }
  return cacheDir;
}

export async function createWorktree(
  repoDir: string,
  baseCommit: string,
): Promise<{ parent: string; worktree: string }> {
  const parent = await mkdtemp(join(tmpdir(), "taskrun-"));
  const worktree = join(parent, "worktree");
  await gitOrThrow(["worktree", "add", "--detach", worktree, baseCommit], repoDir);
  return { parent, worktree };
}

export async function removeWorktree(repoDir: string, parent: string, worktree: string): Promise<void> {
  const removed = await git(["worktree", "remove", "--force", worktree], repoDir);
  if (removed.exitCode !== 0) {
    await rm(parent, { recursive: true, force: true });
  }
}

export async function runSetup(commands: string[], cwd: string): Promise<void> {
  for (const command of commands) {
    const result = await runProcess(["sh", "-c", command], { cwd });
    if (result.exitCode !== 0) {
      const stderr = new TextDecoder().decode(result.stderr).trim();
      throw new Error(
        `setup command failed (${result.exitCode}): ${command}${stderr.length > 0 ? `: ${stderr}` : ""}`,
      );
    }
  }
}
