import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { release } from "node:os";
import { join, relative, resolve } from "node:path";
import {
  finishReceipt,
  initReceipt,
  recordDiff,
  runProcess,
  sha256Hex,
  writeJsonAtomic,
  type AgentInfo,
  type ReceiptSession,
} from "../../receipt/src/index.ts";
import { createAgentAdapter, normalizeHarness } from "./adapters/agent.ts";
import { createWorktree, removeWorktree, resolveRepo, runSetup } from "./adapters/worktree.ts";
import { gradeTask } from "./grade.ts";
import { loadTask } from "./task.ts";
import type { RunManifest, RunTaskInput, TaskRun } from "./types.ts";

async function harnessVersion(harness: string): Promise<string | null> {
  if (harness === "generic") return null;
  const binary =
    harness === "t3" ? "t3" : harness === "codex" ? (process.env.CODEX_BIN ?? "codex") : harness;
  try {
    const result = await runProcess([binary, "--version"], {
      cwd: process.cwd(),
      timeoutMs: 5000,
    });
    if (result.exitCode !== 0) return null;
    const decoder = new TextDecoder();
    const text = decoder.decode(result.stdout).trim() || decoder.decode(result.stderr).trim();
    const firstLine = text.split("\n")[0]?.trim();
    return firstLine !== undefined && firstLine.length > 0 ? firstLine : null;
  } catch {
    return null;
  }
}

export async function runTask(input: RunTaskInput): Promise<TaskRun> {
  const task = await loadTask(input.taskPath);
  const repoDir = await resolveRepo(task.repo);
  const { parent, worktree } = await createWorktree(repoDir, task.baseCommit);
  const resultsDir = resolve(input.resultsDir ?? "results");
  const runId = randomUUID();
  const receiptRoot = join(resultsDir, runId, "receipt");
  const timeoutSeconds = input.timeoutSeconds ?? task.timeoutSeconds;
  const timeoutMs = timeoutSeconds * 1000;
  let session: ReceiptSession | undefined;

  try {
    if (task.setup !== undefined) {
      await runSetup(task.setup, worktree);
    }
    const harness = normalizeHarness(input.harness);
    const agent: AgentInfo = { harness, model: input.model };
    session = await initReceipt({
      task: { prompt: task.prompt, repo: task.repo, baseCommit: task.baseCommit },
      agent,
      cwd: worktree,
      receiptRoot,
      title: task.title,
      now: input.now,
    });
    const adapter = createAgentAdapter(input.harness, {
      agentCmd: input.agentCmd,
      provider: input.provider,
    });
    const agentResult = await adapter.run({
      prompt: task.prompt,
      cwd: worktree,
      model: input.model,
      harness: input.harness,
      timeoutMs,
      receipt: session,
      agentCmd: input.agentCmd,
    });
    await recordDiff(session, { baseCommit: task.baseCommit, cwd: worktree });
    const grade = await gradeTask(task, worktree, session);
    const result: TaskRun["result"] = agentResult.timedOut ? "timeout" : grade.passed ? "pass" : "fail";
    const receipt = await finishReceipt(session, {
      status: agentResult.timedOut ? "failed" : "completed",
      summary: `Task ${task.id} ${result} on ${input.model}`,
      now: input.now,
    });
    const receiptJsonPath = join(session.dir, "receipt.json");
    const manifest: RunManifest = {
      taskHash: sha256Hex(await readFile(resolve(input.taskPath), "utf8")),
      baseCommit: task.baseCommit,
      model: input.model,
      harness: session.agent.harness,
      harnessVersion: await harnessVersion(input.harness),
      os: `${process.platform} ${release()}`,
      node: process.version,
      createdAt: session.createdAt,
    };
    const taskRun: TaskRun = {
      id: runId,
      taskId: task.id,
      startedAt: session.createdAt,
      finishedAt: input.now ?? new Date().toISOString(),
      agent: session.agent,
      result,
      receiptId: receipt.id,
      receiptPath: relative(process.cwd(), receiptJsonPath),
      receiptHash: receipt.hash,
      durationMs: receipt.summary.durationMs,
      tokens: receipt.summary.tokens,
      costUsd: receipt.summary.costUsd,
      grade,
      manifest,
    };
    await writeJsonAtomic(join(resultsDir, `${runId}.json`), taskRun);
    return taskRun;
  } catch (error) {
    if (session !== undefined) {
      const last = session.events.at(-1);
      if (last?.kind !== "session_end") {
        const message = error instanceof Error ? error.message : String(error);
        await finishReceipt(session, {
          status: "failed",
          summary: `Task ${task.id} errored: ${message}`,
          now: input.now,
        });
      }
    }
    throw error;
  } finally {
    if (input.keep !== true) {
      await removeWorktree(repoDir, parent, worktree);
    }
  }
}
