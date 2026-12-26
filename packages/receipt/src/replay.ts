import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { sha256Hex } from "./canonical.ts";
import { git, gitOrThrow, isGitRepo } from "./adapters/git.ts";
import { runProcess } from "./adapters/process.ts";
import { combineOutput } from "./recorder.ts";
import { writeJsonAtomic } from "./store.ts";
import { verifyReceipt } from "./verify.ts";
import {
  asSha256,
  type CommandEvent,
  type DiffEvent,
  type ReceiptId,
  type ReplayResult,
  type ReplayStep,
  type SessionStartEvent,
  type TestEvent,
} from "./types.ts";

async function resolveRepoDir(receipt: { task: { repo: string } }, start: SessionStartEvent): Promise<string> {
  if (await isGitRepo(start.cwd)) return start.cwd;
  if (receipt.task.repo.length > 0 && (await isGitRepo(receipt.task.repo))) return receipt.task.repo;
  throw new Error(`Receipt has no git repo to replay in (cwd: ${start.cwd}, repo: ${receipt.task.repo})`);
}

async function cleanup(repoDir: string, parent: string, worktree: string): Promise<void> {
  const removed = await git(["worktree", "remove", "--force", worktree], repoDir);
  if (removed.exitCode !== 0) {
    await rm(parent, { recursive: true, force: true });
  }
}

export async function replayReceipt(
  receiptPath: string,
  options: { keep?: boolean; worktreeRoot?: string } = {},
): Promise<ReplayResult> {
  const verified = await verifyReceipt(receiptPath);
  if (!verified.ok) {
    const messages = verified.errors.map((error) => `${error.code}: ${error.message}`).join("; ");
    throw new Error(`Receipt failed verification: ${messages}`);
  }
  const receipt = verified.receipt;
  const receiptDir = verified.receiptDir;
  const start = receipt.events.find((event): event is SessionStartEvent => event.kind === "session_start");
  if (start === undefined) {
    throw new Error("Receipt has no session_start event.");
  }
  const baseCommit = receipt.task.baseCommit || start.task.baseCommit;
  if (baseCommit.length === 0) {
    throw new Error("Receipt has no base commit to replay from.");
  }
  const repoDir = await resolveRepoDir(receipt, start);
  const parent = await mkdtemp(join(options.worktreeRoot ?? tmpdir(), "receipt-replay-"));
  const worktree = join(parent, "worktree");

  const finish = async (result: ReplayResult): Promise<ReplayResult> => {
    await writeJsonAtomic(join(receiptDir, "replay.json"), result);
    if (options.keep !== true) {
      await cleanup(repoDir, parent, worktree);
    }
    return result;
  };

  try {
    await gitOrThrow(["worktree", "add", "--detach", worktree, baseCommit], repoDir);
  } catch (error) {
    await rm(parent, { recursive: true, force: true });
    throw error;
  }

  const lastDiff = [...receipt.events].reverse().find((event): event is DiffEvent => event.kind === "diff");
  if (lastDiff !== undefined) {
    const patchPath = join(receiptDir, lastDiff.patch.path);
    const patch = await readFile(patchPath);
    if (patch.byteLength > 0) {
      const patchFile = join(parent, "changes.patch");
      await writeFile(patchFile, patch);
      const applied = await git(["apply", "--whitespace=nowarn", patchFile], worktree);
      if (applied.exitCode !== 0) {
        return finish({
          ok: false,
          receiptId: receipt.id,
          worktree,
          steps: [],
          error: `patch did not apply: ${applied.stderr.trim()}`,
        });
      }
    }
  }

  const steps: ReplayStep[] = [];
  for (const event of receipt.events) {
    if (event.kind !== "command" && event.kind !== "test") continue;
    const step = await replayStep(event, start, worktree);
    steps.push(step);
  }

  const ok = steps.every((step) => step.exitCodeMatch && step.outputMatch);
  return finish({
    ok,
    receiptId: receipt.id,
    worktree,
    steps,
  });
}

async function replayStep(
  event: CommandEvent | TestEvent,
  start: SessionStartEvent,
  worktree: string,
): Promise<ReplayStep> {
  const rel = relative(start.cwd, event.cwd);
  const cwd = rel.startsWith("..") || isAbsolute(rel) ? worktree : join(worktree, rel);
  const result = await runProcess(event.argv, { cwd });
  const expectedOutputSha = event.kind === "command" ? event.stdout.sha256 : event.output.sha256;
  const actualOutputSha = asSha256(
    event.kind === "command"
      ? sha256Hex(result.stdout)
      : sha256Hex(combineOutput(result.stdout, result.stderr)),
  );
  return {
    kind: event.kind,
    argv: event.argv,
    expectedExitCode: event.exitCode,
    actualExitCode: result.exitCode,
    exitCodeMatch: result.exitCode === event.exitCode,
    expectedOutputSha,
    actualOutputSha,
    outputMatch: actualOutputSha === expectedOutputSha,
    durationMs: result.durationMs,
  };
}

export function replayReceiptId(result: ReplayResult): ReceiptId {
  return result.receiptId;
}
