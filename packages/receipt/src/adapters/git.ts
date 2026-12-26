import { runProcess } from "./process.ts";

export type GitResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export async function git(args: string[], cwd: string): Promise<GitResult> {
  const result = await runProcess(["git", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: new TextDecoder().decode(result.stdout),
    stderr: new TextDecoder().decode(result.stderr),
  };
}

export async function gitOrThrow(args: string[], cwd: string): Promise<string> {
  const result = await git(args, cwd);
  if (result.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

export async function resolveCommit(cwd: string, ref: string): Promise<string> {
  const result = await gitOrThrow(["rev-parse", "--verify", `${ref}^{commit}`], cwd);
  return result.trim();
}

export async function isGitRepo(cwd: string): Promise<boolean> {
  const result = await git(["rev-parse", "--is-inside-work-tree"], cwd);
  return result.exitCode === 0 && result.stdout.trim() === "true";
}

export function parseShortstat(output: string): {
  filesChanged: number;
  insertions: number;
  deletions: number;
} {
  const files = /(\d+) files? changed/.exec(output);
  const insertions = /(\d+) insertions?\(\+\)/.exec(output);
  const deletions = /(\d+) deletions?\(-\)/.exec(output);
  return {
    filesChanged: files ? Number(files[1]) : 0,
    insertions: insertions ? Number(insertions[1]) : 0,
    deletions: deletions ? Number(deletions[1]) : 0,
  };
}
