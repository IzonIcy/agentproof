import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { finishReceipt, initReceipt, recordNote, recordTokenUsage } from "../recorder.ts";
import { firstLine, isRecord } from "../store.ts";
import type {
  AgentInfo,
  Receipt,
  T3ImportInput,
  T3Message,
  T3Thread,
  T3ThreadShow,
  TaskRef,
} from "../types.ts";
import { runProcess } from "./process.ts";

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionalNullableString(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseUsage(value: unknown): T3Thread["usage"] {
  if (!isRecord(value)) return undefined;
  const usage: NonNullable<T3Thread["usage"]> = {};
  const input = optionalNumber(value.input);
  const output = optionalNumber(value.output);
  const cacheRead = optionalNumber(value.cacheRead);
  const cacheWrite = optionalNumber(value.cacheWrite);
  const reasoning = optionalNumber(value.reasoning);
  const costUsd = optionalNumber(value.costUsd);
  if (input !== undefined) usage.input = input;
  if (output !== undefined) usage.output = output;
  if (cacheRead !== undefined) usage.cacheRead = cacheRead;
  if (cacheWrite !== undefined) usage.cacheWrite = cacheWrite;
  if (reasoning !== undefined) usage.reasoning = reasoning;
  if (costUsd !== undefined) usage.costUsd = costUsd;
  return usage;
}

function parseMessage(value: unknown, index: number): T3Message {
  if (!isRecord(value)) {
    throw new Error(`T3 Code message ${index} is not an object`);
  }
  const roleValue = value.role;
  let role: T3Message["role"];
  if (roleValue === "user" || roleValue === "assistant" || roleValue === "system") {
    role = roleValue;
  } else if (value.createdBy === "user") {
    role = "user";
  } else if (value.createdBy === "agent") {
    role = "assistant";
  } else if (value.createdBy === "system") {
    role = "system";
  } else {
    throw new Error(`T3 Code message ${index} has no role`);
  }
  if (typeof value.text !== "string") {
    throw new Error(`T3 Code message ${index} has no text`);
  }
  const message: T3Message = { role, text: value.text };
  const runId = optionalString(value.runId);
  const createdBy = optionalString(value.createdBy);
  const creationSource = optionalString(value.creationSource);
  const senderThreadId = optionalNullableString(value.senderThreadId);
  if (runId !== undefined) message.runId = runId;
  if (createdBy !== undefined) message.createdBy = createdBy;
  if (creationSource !== undefined) message.creationSource = creationSource;
  if (senderThreadId !== undefined) message.senderThreadId = senderThreadId;
  return message;
}

export function parseT3ThreadShow(raw: unknown): T3ThreadShow {
  if (!isRecord(raw)) {
    throw new Error("T3 Code thread JSON is not an object");
  }
  if (!isRecord(raw.thread)) {
    throw new Error("T3 Code thread JSON has no thread object");
  }
  const threadRaw = raw.thread;
  const threadId = optionalString(threadRaw.threadId) ?? optionalString(threadRaw.id);
  if (threadId === undefined) {
    throw new Error("T3 Code thread JSON has no threadId");
  }
  if (!Array.isArray(raw.messages)) {
    throw new Error("T3 Code thread JSON has no messages array");
  }
  const thread: T3Thread = { threadId };
  const title = optionalString(threadRaw.title);
  const status = optionalString(threadRaw.status);
  const providerInstanceId = optionalString(threadRaw.providerInstanceId);
  const model = optionalString(threadRaw.model);
  const worktreePath = optionalNullableString(threadRaw.worktreePath);
  const branch = optionalNullableString(threadRaw.branch);
  const pendingRequestCount = optionalNumber(threadRaw.pendingRequestCount);
  const itemCount = optionalNumber(threadRaw.itemCount);
  const latestRunId = optionalNullableString(threadRaw.latestRunId);
  const createdAt = optionalString(threadRaw.createdAt);
  const updatedAt = optionalString(threadRaw.updatedAt);
  const usage = parseUsage(threadRaw.usage);
  if (title !== undefined) thread.title = title;
  if (status !== undefined) thread.status = status;
  if (providerInstanceId !== undefined) thread.providerInstanceId = providerInstanceId;
  if (model !== undefined) thread.model = model;
  if (worktreePath !== undefined) thread.worktreePath = worktreePath;
  if (branch !== undefined) thread.branch = branch;
  if (pendingRequestCount !== undefined) thread.pendingRequestCount = pendingRequestCount;
  if (itemCount !== undefined) thread.itemCount = itemCount;
  if (latestRunId !== undefined) thread.latestRunId = latestRunId;
  if (createdAt !== undefined) thread.createdAt = createdAt;
  if (updatedAt !== undefined) thread.updatedAt = updatedAt;
  if (usage !== undefined) thread.usage = usage;

  const messages = raw.messages.map((message, index) => parseMessage(message, index));
  const error = optionalNullableString(raw.error);
  const show: T3ThreadShow = { thread, messages };
  if (error !== undefined) show.error = error;
  return show;
}

async function readThreadJson(input: T3ImportInput): Promise<unknown> {
  if (input.inputPath !== undefined) {
    return JSON.parse(await readFile(resolve(input.inputPath), "utf8")) as unknown;
  }
  if (input.threadId === undefined) {
    throw new Error("importT3Thread needs threadId or inputPath");
  }
  const cwd = input.cwd ?? process.cwd();
  const result = await runProcess(
    ["t3", "thread", "show", input.threadId, "--json", "--messages", "1000"],
    { cwd },
  );
  if (result.exitCode !== 0) {
    const stderr = new TextDecoder().decode(result.stderr).trim();
    throw new Error(`t3 thread show failed: ${stderr.length > 0 ? stderr : `exit ${result.exitCode}`}`);
  }
  const stdout = new TextDecoder().decode(result.stdout);
  return JSON.parse(stdout) as unknown;
}

export async function importT3Thread(input: T3ImportInput): Promise<Receipt> {
  const show = parseT3ThreadShow(await readThreadJson(input));
  const thread = show.thread;
  const firstUser = show.messages.find((message) => message.role === "user");
  const prompt = firstUser?.text.trim() || thread.title || `T3 Code thread ${thread.threadId}`;
  const model = thread.model
    ? `${thread.providerInstanceId ?? "unknown"}/${thread.model}`
    : (thread.providerInstanceId ?? "unknown");
  const agent: AgentInfo = {
    harness: "t3code",
    model,
    sessionId: thread.threadId,
  };
  const task: TaskRef = {
    prompt,
    repo: thread.worktreePath ?? thread.branch ?? "",
    baseCommit: "",
  };
  const cwd = input.cwd ?? thread.worktreePath ?? process.cwd();
  const title = thread.title ?? firstLine(prompt);
  const outDir = input.outDir ?? ".receipt";
  const session = await initReceipt({
    task,
    agent,
    cwd,
    receiptRoot: outDir,
    title,
    now: input.now,
  });

  let skippedFirstUser = false;
  for (const message of show.messages) {
    if (message.role === "system") continue;
    if (message.role === "user" && !skippedFirstUser) {
      skippedFirstUser = true;
      continue;
    }
    await recordNote(session, {
      role: message.role === "user" ? "user" : "agent",
      text: message.text,
    });
  }

  if (thread.usage !== undefined) {
    await recordTokenUsage(session, {
      input: thread.usage.input ?? 0,
      output: thread.usage.output ?? 0,
      cacheRead: thread.usage.cacheRead ?? 0,
      cacheWrite: thread.usage.cacheWrite ?? 0,
      reasoning: thread.usage.reasoning ?? 0,
      costUsd: thread.usage.costUsd ?? null,
    });
  }

  const rawStatus = (thread.status ?? "").toLowerCase();
  let status: "completed" | "failed" | "aborted";
  let inProgressNote = "";
  if (rawStatus === "completed") {
    status = "completed";
  } else if (rawStatus === "failed" || rawStatus === "error") {
    status = "failed";
  } else if (rawStatus === "cancelled" || rawStatus === "stopped" || rawStatus === "aborted") {
    status = "aborted";
  } else {
    status = "aborted";
    inProgressNote = `Imported while the T3 Code thread was still ${thread.status ?? "unknown"}. `;
  }

  const lastAssistant = [...show.messages].reverse().find((message) => message.role === "assistant");
  const finalText = lastAssistant?.text.trim().slice(0, 500) ?? "";
  const summary = `${inProgressNote}${finalText.length > 0 ? finalText : title}`;
  return finishReceipt(session, { status, summary, now: input.now });
}
